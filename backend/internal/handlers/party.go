package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/clock"
	"soniccloud/backend/internal/codes"
	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/httpx"
	"soniccloud/backend/internal/hub"
	"soniccloud/backend/internal/party"
	"soniccloud/backend/internal/protocol"
)

const (
	wsProtocolPrimary = "soniccloud.v1"
	wsProtocolCompat  = "bitchord.v1"
	wsTokenPrefixMain = "soniccloud.token."
	wsTokenPrefixAlt  = "bitchord.token."
)

// IPRateLimiter enforces a fixed-window per-IP request cap.
type IPRateLimiter struct {
	mu      sync.Mutex
	window  time.Duration
	limit   int
	maxKeys int
	entries map[string]ipRateEntry
	swept   time.Time
}

type ipRateEntry struct {
	started time.Time
	count   int
}

// NewIPRateLimiter constructs a fixed-window IP rate limiter.
func NewIPRateLimiter(window time.Duration, limit, maxKeys int) *IPRateLimiter {
	return &IPRateLimiter{
		window:  window,
		limit:   limit,
		maxKeys: maxKeys,
		entries: make(map[string]ipRateEntry),
	}
}

// Allow checks whether ip may proceed under the configured limit.
func (l *IPRateLimiter) Allow(ip string) bool {
	if l.limit <= 0 {
		return true
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.swept) >= time.Second || (l.maxKeys > 0 && len(l.entries) >= l.maxKeys) {
		for key, entry := range l.entries {
			if now.Sub(entry.started) >= l.window {
				delete(l.entries, key)
			}
		}
		l.swept = now
	}

	entry := l.entries[ip]
	if entry.started.IsZero() || now.Sub(entry.started) >= l.window {
		l.entries[ip] = ipRateEntry{started: now, count: 1}
		return true
	}
	if entry.count >= l.limit {
		return false
	}
	entry.count++
	l.entries[ip] = entry
	return true
}

// PartyHandler serves Listen Together REST and WebSocket endpoints.
type PartyHandler struct {
	cfg           config.Config
	db            *pgxpool.Pool
	store         *party.PartyStore
	hub           *hub.Hub
	createLimiter *IPRateLimiter
	upgrader      websocket.Upgrader
}

// NewPartyHandler constructs a PartyHandler.
func NewPartyHandler(cfg config.Config, db *pgxpool.Pool, store *party.PartyStore, h *hub.Hub) *PartyHandler {
	return &PartyHandler{
		cfg:           cfg,
		db:            db,
		store:         store,
		hub:           h,
		createLimiter: NewIPRateLimiter(time.Minute, cfg.JamCreateRatePerMinute, cfg.JamRateLimitMaxEntries),
		upgrader: websocket.Upgrader{
			Subprotocols: []string{wsProtocolPrimary, wsProtocolCompat},
			CheckOrigin: func(r *http.Request) bool {
				origin := r.Header.Get("Origin")
				return origin == "" || cfg.IsAllowedOrigin(origin)
			},
		},
	}
}

// Time returns the authoritative monotonic server clock in milliseconds.
func (h *PartyHandler) Time(w http.ResponseWriter, _ *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]int64{
		"serverMs": clock.NowMs(),
	})
}

// Create creates a new Listen Together party for the authenticated SonicCloud user.
func (h *PartyHandler) Create(w http.ResponseWriter, r *http.Request) {
	if !h.createLimiter.Allow(clientIP(r, h.cfg.JamTrustProxy)) {
		httpx.Error(w, http.StatusTooManyRequests, "Terlalu banyak permintaan membuat party. Coba lagi sebentar.")
		return
	}

	var req protocol.JoinRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Payload pembuatan party tidak valid.")
		return
	}

	user := auth.CurrentUser(r.Context())
	p, member, snap, err := h.store.Create(user.ID, user.DisplayName, nil, req)
	if err != nil {
		writePartyError(w, err)
		return
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{
		"code":  p.Code,
		"token": member.Token,
		"you":   memberViewFromSnap(snap, member.MemberID),
		"party": snap,
	})
}

// Join joins an existing party or reclaims a device slot with its bearer token.
func (h *PartyHandler) Join(w http.ResponseWriter, r *http.Request) {
	rawCode := r.PathValue("code")
	var req protocol.JoinRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Payload bergabung party tidak valid.")
		return
	}

	user := auth.CurrentUser(r.Context())
	bearer := bearerFromHeader(r)
	p, member, snap, rejoined, err := h.store.Join(rawCode, user.ID, user.DisplayName, nil, req, bearer)
	if err != nil {
		writePartyError(w, err)
		return
	}

	if !rejoined {
		h.hub.Broadcast(p.Code, map[string]any{
			"type":            protocol.FrameMembers,
			"members":         snap.Members,
			"hostMemberId":    snap.HostMemberID,
			"hostOnlyControl": snap.HostOnlyControl,
			"maxMembers":      snap.MaxMembers,
		}, member.MemberID)
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"code":     p.Code,
		"token":    member.Token,
		"rejoined": rejoined,
		"you":      memberViewFromSnap(snap, member.MemberID),
		"party":    snap,
	})
}

// Get returns a full party snapshot for an authenticated party member.
func (h *PartyHandler) Get(w http.ResponseWriter, r *http.Request) {
	p, member, ok := h.authenticatePartyMember(w, r)
	if !ok {
		return
	}
	snap := p.Snapshot()
	httpx.JSON(w, http.StatusOK, map[string]any{
		"you":   memberViewFromSnap(snap, member.MemberID),
		"party": snap,
	})
}

// Preview returns non-sensitive public room info for an invite code.
func (h *PartyHandler) Preview(w http.ResponseWriter, r *http.Request) {
	p, ok := h.store.Get(r.PathValue("code"))
	if !ok {
		httpx.Error(w, http.StatusNotFound, "Party tidak ditemukan.")
		return
	}
	httpx.JSON(w, http.StatusOK, p.Preview())
}

// Leave removes the member from the party, closes their socket, and transfers host if needed.
func (h *PartyHandler) Leave(w http.ResponseWriter, r *http.Request) {
	p, member, ok := h.authenticatePartyMember(w, r)
	if !ok {
		return
	}

	removed, members, newHostID := p.Leave(member.MemberID)
	h.hub.CloseMember(p.Code, member.MemberID, "left")

	if removed {
		snap := p.Snapshot()
		h.hub.Broadcast(p.Code, map[string]any{
			"type":            protocol.FrameMembers,
			"members":         members,
			"hostMemberId":    newHostID,
			"hostOnlyControl": snap.HostOnlyControl,
			"maxMembers":      snap.MaxMembers,
		}, "")
	}

	httpx.JSON(w, http.StatusOK, map[string]bool{"left": true})
}

// Invite renders a clean HTML landing page that directs users to SonicCloud's web party view.
func (h *PartyHandler) Invite(w http.ResponseWriter, r *http.Request) {
	code := codes.Normalise(r.PathValue("code"))
	target := strings.TrimRight(h.cfg.FrontendOrigin, "/") + "/party/" + code
	escapedCode := html.EscapeString(code)
	escapedTarget := html.EscapeString(target)

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = fmt.Fprintf(w, `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>Undangan Party SonicCloud — %s</title>
  <meta http-equiv="refresh" content="0;url=%s"/>
</head>
<body style="font-family:system-ui,sans-serif;background:#0d0d14;color:#f4f4f8;display:grid;place-items:center;min-height:100vh;margin:0">
  <div style="text-align:center;padding:24px;max-width:420px">
    <h1>SonicCloud Listen Together</h1>
    <p>Kode Party: <strong>%s</strong></p>
    <p><a href="%s" style="color:#a78bfa">Buka Party di SonicCloud</a></p>
  </div>
</body>
</html>`, escapedCode, escapedTarget, escapedCode, escapedTarget)
}

type wsInboundFrame struct {
	Type            string            `json:"type"`
	ClientMs        *int64            `json:"clientMs,omitempty"`
	Action          string            `json:"action,omitempty"`
	PositionMs      *int64            `json:"positionMs,omitempty"`
	Track           *protocol.Track   `json:"track,omitempty"`
	Queue           []*protocol.Track `json:"queue,omitempty"`
	StartIndex      int               `json:"startIndex,omitempty"`
	Play            *bool             `json:"play,omitempty"`
	Index           *int              `json:"index,omitempty"`
	FromIndex       *int              `json:"fromIndex,omitempty"`
	ToIndex         *int              `json:"toIndex,omitempty"`
	SongID          string            `json:"songId,omitempty"`
	TargetMemberID  string            `json:"targetMemberId,omitempty"`
	MaxMembers      *int              `json:"maxMembers,omitempty"`
	AutoplayEnabled *bool             `json:"autoplayEnabled,omitempty"`
	HostOnlyControl *bool             `json:"hostOnlyControl,omitempty"`
}

// WebSocket upgrades a party member connection and runs the real-time sync loop.
func (h *PartyHandler) WebSocket(w http.ResponseWriter, r *http.Request) {
	p, ok := h.store.Get(r.PathValue("code"))
	if !ok {
		httpx.Error(w, http.StatusNotFound, "Party tidak ditemukan.")
		return
	}

	token, _ := extractWSTokenAndProtocol(r)
	member, authed := p.AuthenticateMember(token)
	if !authed {
		httpx.Error(w, http.StatusUnauthorized, "Token party tidak valid.")
		return
	}

	ws, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("WS_UPGRADE_ERROR: %v", err)
		return
	}

	ws.SetReadLimit(h.cfg.JamWebSocketMaxBytes)
	idleTimeout := time.Duration(h.cfg.JamConnectionIdleMs) * time.Millisecond
	if idleTimeout > 0 {
		_ = ws.SetReadDeadline(time.Now().Add(idleTimeout))
	}

	safeConn := hub.NewSafeConn(ws)
	h.hub.Register(p.Code, member.MemberID, safeConn)
	youView, _ := p.MarkConnected(member.MemberID)
	snap := p.Snapshot()

	safeConn.SendJSON(map[string]any{
		"type":     protocol.FrameWelcome,
		"you":      youView,
		"party":    snap,
		"serverMs": clock.NowMs(),
	})

	h.hub.Broadcast(p.Code, map[string]any{
		"type":            protocol.FrameMembers,
		"members":         snap.Members,
		"hostMemberId":    snap.HostMemberID,
		"hostOnlyControl": snap.HostOnlyControl,
		"maxMembers":      snap.MaxMembers,
	}, member.MemberID)

	defer func() {
		h.hub.Unregister(p.Code, member.MemberID, safeConn)
		safeConn.Close()
		if p.MarkDisconnected(member.MemberID) {
			updatedSnap := p.Snapshot()
			h.hub.Broadcast(p.Code, map[string]any{
				"type":            protocol.FrameMembers,
				"members":         updatedSnap.Members,
				"hostMemberId":    updatedSnap.HostMemberID,
				"hostOnlyControl": updatedSnap.HostOnlyControl,
				"maxMembers":      updatedSnap.MaxMembers,
			}, "")
		}
	}()

	for {
		if idleTimeout > 0 {
			_ = ws.SetReadDeadline(time.Now().Add(idleTimeout))
		}
		_, msgBytes, err := ws.ReadMessage()
		if err != nil {
			return
		}

		if !p.CheckFrameBudget(member.MemberID) {
			safeConn.SendJSON(map[string]any{
				"type":    protocol.FrameError,
				"error":   "rate_limited",
				"message": "Terlalu banyak pesan WebSocket.",
			})
			continue
		}

		var frame wsInboundFrame
		if err := json.Unmarshal(msgBytes, &frame); err != nil {
			safeConn.SendJSON(map[string]any{
				"type":    protocol.FrameError,
				"error":   "invalid_frame",
				"message": "Frame JSON tidak valid.",
			})
			continue
		}

		switch frame.Type {
		case protocol.FramePing:
			safeConn.SendJSON(map[string]any{
				"type":     protocol.FramePong,
				"clientMs": frame.ClientMs,
				"serverMs": clock.NowMs(),
			})

		case protocol.FrameSync:
			safeConn.SendJSON(map[string]any{
				"type":     protocol.FrameState,
				"state":    p.StatePayload(),
				"serverMs": clock.NowMs(),
			})

		case protocol.FrameSyncQueue:
			q, idx, qSeq := p.QueuePayload()
			safeConn.SendJSON(map[string]any{
				"type":       protocol.FrameQueue,
				"queue":      q,
				"queueIndex": idx,
				"queueSeq":   qSeq,
				"serverMs":   clock.NowMs(),
			})

		case protocol.FrameReport:
			// Diagnostic report from client; server remains authoritative.

		case protocol.FrameControl:
			h.handleWSControl(r.Context(), p, member.MemberID, safeConn, frame)

		default:
			safeConn.SendJSON(map[string]any{
				"type":    protocol.FrameError,
				"error":   "unknown_frame",
				"message": "Tipe frame tidak dikenal.",
			})
		}
	}
}

func (h *PartyHandler) handleWSControl(ctx context.Context, p *party.Party, memberID string, conn *hub.SafeConn, frame wsInboundFrame) {
	in := party.ControlInput{
		Action:          frame.Action,
		PositionMs:      frame.PositionMs,
		StartIndex:      frame.StartIndex,
		Play:            frame.Play,
		Index:           frame.Index,
		FromIndex:       frame.FromIndex,
		ToIndex:         frame.ToIndex,
		SongID:          strings.TrimSpace(frame.SongID),
		TargetMemberID:  strings.TrimSpace(frame.TargetMemberID),
		MaxMembers:      frame.MaxMembers,
		AutoplayEnabled: frame.AutoplayEnabled,
		HostOnlyControl: frame.HostOnlyControl,
	}

	if frame.Track != nil {
		resolved, err := h.resolvePublishedTrack(ctx, frame.Track)
		if err != nil {
			conn.SendJSON(map[string]any{
				"type":    protocol.FrameError,
				"error":   "invalid_track",
				"message": err.Error(),
			})
			return
		}
		in.Track = resolved
	}

	if frame.Action == protocol.ActionSetQueue {
		resolvedQueue := make([]*protocol.Track, 0, len(frame.Queue))
		for _, item := range frame.Queue {
			resolved, err := h.resolvePublishedTrack(ctx, item)
			if err != nil {
				conn.SendJSON(map[string]any{
					"type":    protocol.FrameError,
					"error":   "invalid_track",
					"message": err.Error(),
				})
				return
			}
			resolvedQueue = append(resolvedQueue, resolved)
		}
		in.Queue = resolvedQueue
	}

	outcome, err := p.ApplyControl(memberID, in)
	if err != nil {
		var pErr *party.PartyError
		code := "control_error"
		msg := err.Error()
		if errors.As(err, &pErr) {
			code = pErr.Code
			msg = pErr.Message
		}
		conn.SendJSON(map[string]any{
			"type":    protocol.FrameError,
			"error":   code,
			"message": msg,
		})
		return
	}

	nowMs := clock.NowMs()
	if outcome.KickedMemberID != "" {
		h.hub.CloseMember(p.Code, outcome.KickedMemberID, "kicked")
	}
	if outcome.QueueChanged {
		h.hub.Broadcast(p.Code, map[string]any{
			"type":       protocol.FrameQueue,
			"queue":      outcome.Queue,
			"queueIndex": outcome.State.QueueIndex,
			"queueSeq":   outcome.State.QueueSeq,
			"serverMs":   nowMs,
		}, "")
	}
	if outcome.StateChanged {
		h.hub.Broadcast(p.Code, map[string]any{
			"type":     protocol.FrameState,
			"state":    outcome.State,
			"serverMs": nowMs,
		}, "")
	}
	if outcome.MembersChanged {
		h.hub.Broadcast(p.Code, map[string]any{
			"type":            protocol.FrameMembers,
			"members":         outcome.Members,
			"hostMemberId":    outcome.HostMemberID,
			"hostOnlyControl": outcome.HostOnly,
			"maxMembers":      outcome.MaxMembers,
		}, "")
	}
}

func (h *PartyHandler) resolvePublishedTrack(ctx context.Context, raw *protocol.Track) (*protocol.Track, error) {
	if raw == nil {
		return nil, errors.New("Track lagu wajib diisi.")
	}

	if raw.SourceType == "YOUTUBE" || (raw.VideoID != nil && strings.TrimSpace(*raw.VideoID) != "") {
		vidInput := ""
		if raw.VideoID != nil {
			vidInput = *raw.VideoID
		}
		if vidInput == "" {
			vidInput = strings.TrimPrefix(strings.TrimSpace(raw.SongID), "yt:")
		}
		vid := ExtractYouTubeVideoID(vidInput)
		if vid == "" {
			return nil, errors.New("Video ID YouTube tidak valid.")
		}
		songID := strings.TrimSpace(raw.SongID)
		if songID == "" {
			songID = "yt:" + vid
		}
		thumb := fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", vid)
		if raw.ThumbnailURL != nil && strings.TrimSpace(*raw.ThumbnailURL) != "" {
			thumb = strings.TrimSpace(*raw.ThumbnailURL)
		}
		title := strings.TrimSpace(raw.Title)
		if title == "" {
			title = "YouTube Track " + vid
		}
		artist := strings.TrimSpace(raw.Artist)
		if artist == "" {
			artist = "YouTube"
		}
		return &protocol.Track{
			SongID:       songID,
			SourceType:   "YOUTUBE",
			VideoID:      &vid,
			Title:        title,
			Artist:       artist,
			Genre:        raw.Genre,
			ThumbnailURL: &thumb,
			DurationMs:   raw.DurationMs,
			FromAutoplay: raw.FromAutoplay,
		}, nil
	}

	if strings.TrimSpace(raw.SongID) == "" {
		return nil, errors.New("songId lagu wajib diisi.")
	}
	songID := strings.TrimSpace(raw.SongID)
	if h.db == nil || !httpx.IsUUID(songID) {
		return &protocol.Track{
			SongID:       songID,
			SourceType:   raw.SourceType,
			VideoID:      raw.VideoID,
			Title:        strings.TrimSpace(raw.Title),
			Artist:       strings.TrimSpace(raw.Artist),
			Genre:        raw.Genre,
			ThumbnailURL: raw.ThumbnailURL,
			DurationMs:   raw.DurationMs,
			FromAutoplay: raw.FromAutoplay,
		}, nil
	}

	var title, artist, genreName, sourceType string
	var durationSec int
	var coverKey, ytVideoID, ytThumb *string
	err := h.db.QueryRow(
		ctx,
		`SELECT s.title, s.artist, g.name, s.duration_seconds, s.cover_object_key,
		        s.source_type::text, s.youtube_video_id, s.thumbnail_url
		 FROM songs s
		 JOIN genres g ON g.id = s.genre_id
		 WHERE s.id = $1::uuid AND s.status = 'PUBLISHED'`,
		songID,
	).Scan(&title, &artist, &genreName, &durationSec, &coverKey, &sourceType, &ytVideoID, &ytThumb)
	if err != nil {
		return nil, errors.New("Lagu tidak ditemukan atau belum dipublikasikan.")
	}

	durMs := int64(durationSec) * 1000
	var thumbPtr *string
	if coverKey != nil && *coverKey != "" {
		thumb := "/api/songs/" + songID + "/cover"
		thumbPtr = &thumb
	} else if ytThumb != nil && *ytThumb != "" {
		thumbPtr = ytThumb
	}
	return &protocol.Track{
		SongID:       songID,
		SourceType:   sourceType,
		VideoID:      ytVideoID,
		Title:        title,
		Artist:       artist,
		Genre:        &genreName,
		ThumbnailURL: thumbPtr,
		DurationMs:   &durMs,
		FromAutoplay: raw.FromAutoplay,
	}, nil
}

// StartHeartbeatLoop periodically fans out state heartbeats and sweeps expired rooms/members.
func StartHeartbeatLoop(ctx context.Context, cfg config.Config, store *party.PartyStore, h *hub.Hub) {
	interval := time.Duration(cfg.JamStateHeartbeatMs) * time.Millisecond
	if interval <= 0 {
		interval = 5 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			HeartbeatPass(store, h)
		}
	}
}

// HeartbeatPass runs one sweep + parallel state broadcast across active parties.
func HeartbeatPass(store *party.PartyStore, h *hub.Hub) {
	nowMs := clock.NowMs()
	sweep := store.Sweep(nowMs)
	for _, code := range sweep.ExpiredCodes {
		h.CloseRoom(code, "expired")
	}
	for code, members := range sweep.GraceRemoved {
		if p, ok := store.Get(code); ok {
			snap := p.Snapshot()
			h.Broadcast(code, map[string]any{
				"type":            protocol.FrameMembers,
				"members":         members,
				"hostMemberId":    snap.HostMemberID,
				"hostOnlyControl": snap.HostOnlyControl,
				"maxMembers":      snap.MaxMembers,
			}, "")
		}
	}

	codesList := store.Codes()
	var wg sync.WaitGroup
	for _, code := range codesList {
		p, ok := store.Get(code)
		if !ok {
			continue
		}
		wg.Add(1)
		go func(rm *party.Party) {
			defer wg.Done()
			h.Broadcast(rm.Code, map[string]any{
				"type":     protocol.FrameState,
				"state":    rm.StatePayload(),
				"serverMs": nowMs,
			}, "")
		}(p)
	}
	wg.Wait()
}

func (h *PartyHandler) authenticatePartyMember(w http.ResponseWriter, r *http.Request) (*party.Party, *party.Member, bool) {
	p, ok := h.store.Get(r.PathValue("code"))
	if !ok {
		httpx.Error(w, http.StatusNotFound, "Party tidak ditemukan.")
		return nil, nil, false
	}
	token := bearerFromHeader(r)
	member, authed := p.AuthenticateMember(token)
	if !authed {
		httpx.Error(w, http.StatusUnauthorized, "Token party tidak valid.")
		return nil, nil, false
	}
	return p, member, true
}

func memberViewFromSnap(snap party.PartySnapshot, memberID string) party.MemberView {
	for _, m := range snap.Members {
		if m.MemberID == memberID {
			return m
		}
	}
	return party.MemberView{MemberID: memberID}
}

func writePartyError(w http.ResponseWriter, err error) {
	var pErr *party.PartyError
	if errors.As(err, &pErr) {
		httpx.JSON(w, pErr.Status, map[string]string{
			"error":   pErr.Message,
			"code":    pErr.Code,
			"message": pErr.Message,
		})
		return
	}
	log.Printf("PARTY_ERROR: %v", err)
	httpx.Error(w, http.StatusInternalServerError, "Terjadi kesalahan pada server party.")
}

func bearerFromHeader(r *http.Request) string {
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authz) > 7 && strings.EqualFold(authz[:7], "Bearer ") {
		return strings.TrimSpace(authz[7:])
	}
	return ""
}

func extractWSTokenAndProtocol(r *http.Request) (token string, selectedProto string) {
	if tok := bearerFromHeader(r); tok != "" {
		return tok, ""
	}
	for _, proto := range websocket.Subprotocols(r) {
		switch {
		case proto == wsProtocolPrimary && selectedProto == "":
			selectedProto = wsProtocolPrimary
		case proto == wsProtocolCompat && selectedProto == "":
			selectedProto = wsProtocolCompat
		case strings.HasPrefix(proto, wsTokenPrefixMain):
			token = strings.TrimPrefix(proto, wsTokenPrefixMain)
		case strings.HasPrefix(proto, wsTokenPrefixAlt) && token == "":
			token = strings.TrimPrefix(proto, wsTokenPrefixAlt)
		}
	}
	return token, selectedProto
}

func clientIP(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			if first, _, ok := strings.Cut(xff, ","); ok {
				return strings.TrimSpace(first)
			}
			return xff
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}
