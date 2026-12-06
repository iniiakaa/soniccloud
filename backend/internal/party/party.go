package party

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"net/http"
	"sort"
	"strings"
	"sync"
	"unicode/utf8"

	"soniccloud/backend/internal/clock"
	"soniccloud/backend/internal/codes"
	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/protocol"
)

// PartyError carries an HTTP status code, machine error code, and human message.
type PartyError struct {
	Status  int    `json:"status"`
	Code    string `json:"error"`
	Message string `json:"message"`
}

func (e *PartyError) Error() string {
	return e.Message
}

func newPartyError(status int, code, message string) *PartyError {
	return &PartyError{Status: status, Code: code, Message: message}
}

// TokenBucket implements a millisecond-resolution token bucket rate limiter.
type TokenBucket struct {
	capacity   float64
	ratePerMs  float64
	tokens     float64
	lastRefill int64
}

func newTokenBucket(ratePerSec float64, nowMs int64) TokenBucket {
	if ratePerSec <= 0 {
		ratePerSec = 1
	}
	return TokenBucket{
		capacity:   ratePerSec,
		ratePerMs:  ratePerSec / 1000.0,
		tokens:     ratePerSec,
		lastRefill: nowMs,
	}
}

func (b *TokenBucket) Allow(nowMs int64) bool {
	if nowMs > b.lastRefill {
		b.tokens += float64(nowMs-b.lastRefill) * b.ratePerMs
		if b.tokens > b.capacity {
			b.tokens = b.capacity
		}
		b.lastRefill = nowMs
	}
	if b.tokens < 1.0 {
		return false
	}
	b.tokens -= 1.0
	return true
}

// Member represents a connected or temporarily disconnected device in a party.
type Member struct {
	MemberID         string      `json:"memberId"`
	UserID           string      `json:"userId"`
	DeviceID         string      `json:"deviceId"`
	DisplayName      string      `json:"displayName"`
	AvatarURL        *string     `json:"avatarUrl,omitempty"`
	JoinedAtMs       int64       `json:"joinedAtMs"`
	Connected        bool        `json:"connected"`
	LastSeenMs       int64       `json:"-"`
	DisconnectedAtMs *int64      `json:"-"`
	Token            string      `json:"-"`
	FrameBudget      TokenBucket `json:"-"`
	ControlBudget    TokenBucket `json:"-"`
	ChatBudget       TokenBucket `json:"-"`
}

// MemberView is the public/snapshot representation of a member with host status.
type MemberView struct {
	MemberID    string  `json:"memberId"`
	UserID      string  `json:"userId"`
	DisplayName string  `json:"displayName"`
	AvatarURL   *string `json:"avatarUrl,omitempty"`
	IsHost      bool    `json:"isHost"`
	Connected   bool    `json:"connected"`
	JoinedAtMs  int64   `json:"joinedAtMs"`
}

// PlaybackState stores the authoritative anchor-based room playback state.
type PlaybackState struct {
	Track           *protocol.Track   `json:"track"`
	Queue           []*protocol.Track `json:"-"`
	QueueIndex      int               `json:"queueIndex"`
	IsPlaying       bool              `json:"isPlaying"`
	PositionMs      int64             `json:"positionMs"`
	AnchorMs        int64             `json:"anchorMs"`
	Seq             int               `json:"seq"`
	QueueSeq        int               `json:"queueSeq"`
	UpdatedBy       *string           `json:"updatedBy"`
	UpdatedAtMs     int64             `json:"updatedAtMs"`
	AutoplayEnabled bool              `json:"autoplayEnabled"`
}

// PositionAt computes the authoritative playhead position at server time nowMs.
func (s *PlaybackState) PositionAt(nowMs int64) int64 {
	if !s.IsPlaying {
		return clampPos(s.PositionMs, s.Track)
	}
	elapsed := nowMs - s.AnchorMs
	if elapsed < 0 {
		elapsed = 0
	}
	return clampPos(s.PositionMs+elapsed, s.Track)
}

func clampPos(pos int64, track *protocol.Track) int64 {
	if pos < 0 {
		pos = 0
	}
	if track != nil && track.DurationMs != nil && *track.DurationMs > 0 && pos > *track.DurationMs {
		return *track.DurationMs
	}
	return pos
}

// StateWire is the compact state frame payload (excluding the full queue).
type StateWire struct {
	Track           *protocol.Track `json:"track"`
	QueueIndex      int             `json:"queueIndex"`
	QueueLength     int             `json:"queueLength"`
	IsPlaying       bool            `json:"isPlaying"`
	PositionMs      int64           `json:"positionMs"`
	AnchorMs        int64           `json:"anchorMs"`
	Seq             int             `json:"seq"`
	QueueSeq        int             `json:"queueSeq"`
	UpdatedBy       *string         `json:"updatedBy"`
	UpdatedAtMs     int64           `json:"updatedAtMs"`
	AutoplayEnabled bool            `json:"autoplayEnabled"`
}

// ChatMessage represents a single live message sent inside a Listen Together room.
type ChatMessage struct {
	ID          string  `json:"id"`
	MemberID    string  `json:"memberId"`
	UserID      string  `json:"userId"`
	DisplayName string  `json:"displayName"`
	AvatarURL   *string `json:"avatarUrl,omitempty"`
	Message     string  `json:"message"`
	SentAtMs    int64   `json:"sentAtMs"`
}

// PartySnapshot is the full room state sent on create, join, welcome, and GET.
type PartySnapshot struct {
	Code            string            `json:"code"`
	HostMemberID    string            `json:"hostMemberId"`
	HostOnlyControl bool              `json:"hostOnlyControl"`
	MaxMembers      int               `json:"maxMembers"`
	CreatedAtMs     int64             `json:"createdAtMs"`
	State           StateWire         `json:"state"`
	Queue           []*protocol.Track `json:"queue"`
	Members         []MemberView      `json:"members"`
	Chat            []ChatMessage     `json:"chat"`
}

// PartyPreview is the unauthenticated preview metadata for an invite code.
type PartyPreview struct {
	Code        string `json:"code"`
	HostName    string `json:"hostName"`
	MemberCount int    `json:"memberCount"`
	MaxMembers  int    `json:"maxMembers"`
	Members     []struct {
		DisplayName string  `json:"displayName"`
		AvatarURL   *string `json:"avatarUrl,omitempty"`
		IsHost      bool    `json:"isHost"`
	} `json:"members"`
}

// Party represents a single synchronized listening room.
type Party struct {
	mu              sync.Mutex
	Code            string
	CreatedAtMs     int64
	HostMemberID    string
	HostOnlyControl bool
	MaxMembers      int
	EmptySinceMs    *int64
	Members         map[string]*Member
	State           PlaybackState
	Chat            []ChatMessage
	cfg             config.Config
}

// PartyStore manages all active in-memory parties.
type PartyStore struct {
	mu      sync.RWMutex
	parties map[string]*Party
	cfg     config.Config
}

// NewPartyStore creates an empty PartyStore using cfg defaults.
func NewPartyStore(cfg config.Config) *PartyStore {
	return &PartyStore{
		parties: make(map[string]*Party),
		cfg:     cfg,
	}
}

// Count returns the current number of active parties.
func (s *PartyStore) Count() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.parties)
}

// Codes returns a snapshot slice of all active party codes.
func (s *PartyStore) Codes() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]string, 0, len(s.parties))
	for c := range s.parties {
		out = append(out, c)
	}
	return out
}

// Get looks up a party by normalised code.
func (s *PartyStore) Get(rawCode string) (*Party, bool) {
	code := codes.Normalise(rawCode)
	s.mu.RLock()
	p, ok := s.parties[code]
	s.mu.RUnlock()
	return p, ok
}

// Create allocates a new party and joins the creator as host.
func (s *PartyStore) Create(userID, displayName string, avatarURL *string, req protocol.JoinRequest) (*Party, *Member, PartySnapshot, error) {
	if err := req.Validate(); err != nil {
		return nil, nil, PartySnapshot{}, newPartyError(http.StatusUnprocessableEntity, "invalid_request", err.Error())
	}

	nowMs := clock.NowMs()
	maxMembers := s.cfg.JamMaxMembers
	if req.MaxMembers != nil {
		maxMembers = *req.MaxMembers
	}
	autoplay := false
	if req.AutoplayEnabled != nil {
		autoplay = *req.AutoplayEnabled
	}

	memberID, err := randomHex(8)
	if err != nil {
		return nil, nil, PartySnapshot{}, err
	}
	token, err := randomHex(24)
	if err != nil {
		return nil, nil, PartySnapshot{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.cfg.JamMaxParties > 0 && len(s.parties) >= s.cfg.JamMaxParties {
		return nil, nil, PartySnapshot{}, newPartyError(http.StatusServiceUnavailable, "capacity_reached", "Party server capacity reached")
	}

	var code string
	for i := 0; i < 16; i++ {
		candidate, genErr := codes.Generate(6)
		if genErr != nil {
			return nil, nil, PartySnapshot{}, genErr
		}
		if _, exists := s.parties[candidate]; !exists {
			code = candidate
			break
		}
	}
	if code == "" {
		return nil, nil, PartySnapshot{}, errors.New("could not allocate unique party code")
	}

	member := &Member{
		MemberID:      memberID,
		UserID:        userID,
		DeviceID:      req.DeviceID,
		DisplayName:   displayName,
		AvatarURL:     avatarURL,
		JoinedAtMs:    nowMs,
		Connected:     false,
		LastSeenMs:    nowMs,
		Token:         token,
		FrameBudget:   newTokenBucket(s.cfg.JamFrameRatePerSecond, nowMs),
		ControlBudget: newTokenBucket(s.cfg.JamControlRatePerSecond, nowMs),
		ChatBudget:    newTokenBucket(4, nowMs),
	}

	p := &Party{
		Code:         code,
		CreatedAtMs:  nowMs,
		HostMemberID: memberID,
		MaxMembers:   maxMembers,
		EmptySinceMs: &nowMs,
		Members:      map[string]*Member{memberID: member},
		State: PlaybackState{
			Queue:           []*protocol.Track{},
			QueueIndex:      -1,
			AnchorMs:        nowMs,
			UpdatedAtMs:     nowMs,
			AutoplayEnabled: autoplay,
		},
		cfg: s.cfg,
	}

	s.parties[code] = p
	return p, member, p.Snapshot(), nil
}

// Join joins an existing party or reclaims an existing deviceId slot using its bearer token.
func (s *PartyStore) Join(rawCode, userID, displayName string, avatarURL *string, req protocol.JoinRequest, bearerToken string) (*Party, *Member, PartySnapshot, bool, error) {
	if err := req.Validate(); err != nil {
		return nil, nil, PartySnapshot{}, false, newPartyError(http.StatusUnprocessableEntity, "invalid_request", err.Error())
	}

	p, ok := s.Get(rawCode)
	if !ok {
		return nil, nil, PartySnapshot{}, false, newPartyError(http.StatusNotFound, "party_not_found", "Party tidak ditemukan.")
	}

	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()

	for _, existing := range p.Members {
		if existing.DeviceID == req.DeviceID && existing.UserID == userID {
			if bearerToken == "" || subtle.ConstantTimeCompare([]byte(existing.Token), []byte(bearerToken)) != 1 {
				return nil, nil, PartySnapshot{}, false, newPartyError(http.StatusUnauthorized, "rejoin_token_required", "Token diperlukan untuk rejoin perangkat ini.")
			}
			existing.DisplayName = displayName
			existing.AvatarURL = avatarURL
			existing.LastSeenMs = nowMs
			existing.DisconnectedAtMs = nil
			return p, existing, p.snapshotLocked(), true, nil
		}
	}

	if len(p.Members) >= p.MaxMembers {
		return nil, nil, PartySnapshot{}, false, newPartyError(http.StatusConflict, "party_full", "Party sudah penuh.")
	}

	memberID, err := randomHex(8)
	if err != nil {
		return nil, nil, PartySnapshot{}, false, err
	}
	token, err := randomHex(24)
	if err != nil {
		return nil, nil, PartySnapshot{}, false, err
	}

	member := &Member{
		MemberID:      memberID,
		UserID:        userID,
		DeviceID:      req.DeviceID,
		DisplayName:   displayName,
		AvatarURL:     avatarURL,
		JoinedAtMs:    nowMs,
		Connected:     false,
		LastSeenMs:    nowMs,
		Token:         token,
		FrameBudget:   newTokenBucket(p.cfg.JamFrameRatePerSecond, nowMs),
		ControlBudget: newTokenBucket(p.cfg.JamControlRatePerSecond, nowMs),
		ChatBudget:    newTokenBucket(4, nowMs),
	}
	p.Members[memberID] = member
	return p, member, p.snapshotLocked(), false, nil
}

// AuthenticateMember verifies a member bearer token against the party.
func (p *Party) AuthenticateMember(token string) (*Member, bool) {
	if token == "" {
		return nil, false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	for _, m := range p.Members {
		if subtle.ConstantTimeCompare([]byte(m.Token), []byte(token)) == 1 {
			return m, true
		}
	}
	return nil, false
}

// MarkConnected sets a member connected and clears any empty-room timer.
func (p *Party) MarkConnected(memberID string) (MemberView, bool) {
	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()
	m, ok := p.Members[memberID]
	if !ok {
		return MemberView{}, false
	}
	m.Connected = true
	m.DisconnectedAtMs = nil
	m.LastSeenMs = nowMs
	p.EmptySinceMs = nil
	return memberToView(m, p.HostMemberID), true
}

// MarkDisconnected transitions a member into the disconnect grace period.
func (p *Party) MarkDisconnected(memberID string) bool {
	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()
	m, ok := p.Members[memberID]
	if !ok {
		return false
	}
	m.Connected = false
	m.DisconnectedAtMs = &nowMs
	p.refreshEmptyLocked(nowMs)
	return true
}

// Leave removes a member from the party and inherits host status if needed.
func (p *Party) Leave(memberID string) (removed bool, members []MemberView, newHostID string) {
	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()
	if _, ok := p.Members[memberID]; !ok {
		return false, nil, p.HostMemberID
	}
	delete(p.Members, memberID)
	if p.HostMemberID == memberID {
		p.HostMemberID = p.pickNextHostLocked()
	}
	p.refreshEmptyLocked(nowMs)
	return true, p.membersViewLocked(), p.HostMemberID
}

// Snapshot returns a thread-safe full snapshot of the party.
func (p *Party) Snapshot() PartySnapshot {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.snapshotLocked()
}

// Preview returns non-sensitive public room info for invite previews.
func (p *Party) Preview() PartyPreview {
	p.mu.Lock()
	defer p.mu.Unlock()

	views := p.membersViewLocked()
	hostName := ""
	for _, m := range views {
		if m.IsHost {
			hostName = m.DisplayName
			break
		}
	}
	preview := PartyPreview{
		Code:        p.Code,
		HostName:    hostName,
		MemberCount: len(views),
		MaxMembers:  p.MaxMembers,
	}
	for _, m := range views {
		preview.Members = append(preview.Members, struct {
			DisplayName string  `json:"displayName"`
			AvatarURL   *string `json:"avatarUrl,omitempty"`
			IsHost      bool    `json:"isHost"`
		}{
			DisplayName: m.DisplayName,
			AvatarURL:   m.AvatarURL,
			IsHost:      m.IsHost,
		})
	}
	return preview
}

// StatePayload returns the compact StateWire frame payload.
func (p *Party) StatePayload() StateWire {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.stateWireLocked()
}

// QueuePayload returns the current queue and queue metadata.
func (p *Party) QueuePayload() (queue []*protocol.Track, queueIndex int, queueSeq int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return cloneQueue(p.State.Queue), p.State.QueueIndex, p.State.QueueSeq
}

// MembersPayload returns the ordered list of member views.
func (p *Party) MembersPayload() []MemberView {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.membersViewLocked()
}

// CheckFrameBudget enforces the per-member WebSocket frame rate limit.
func (p *Party) CheckFrameBudget(memberID string) bool {
	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()
	m := p.Members[memberID]
	if m == nil {
		return false
	}
	m.LastSeenMs = nowMs
	return m.FrameBudget.Allow(nowMs)
}

// AddChatMessage validates, rate-limits, and appends a live chat message to the room history.
func (p *Party) AddChatMessage(memberID, rawMessage string) (ChatMessage, error) {
	text := strings.TrimSpace(rawMessage)
	if text == "" {
		return ChatMessage{}, newPartyError(http.StatusBadRequest, "empty_message", "Pesan obrolan tidak boleh kosong.")
	}
	if utf8.RuneCountInString(text) > 500 {
		return ChatMessage{}, newPartyError(http.StatusBadRequest, "message_too_long", "Pesan maksimal 500 karakter.")
	}

	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()

	actor := p.Members[memberID]
	if actor == nil {
		return ChatMessage{}, newPartyError(http.StatusUnauthorized, "not_a_member", "Bukan anggota party.")
	}
	if !actor.ChatBudget.Allow(nowMs) {
		return ChatMessage{}, newPartyError(http.StatusTooManyRequests, "rate_limited", "Terlalu banyak pesan obrolan.")
	}

	msgID, err := randomHex(8)
	if err != nil {
		msgID = actor.MemberID
	}

	msg := ChatMessage{
		ID:          msgID,
		MemberID:    actor.MemberID,
		UserID:      actor.UserID,
		DisplayName: actor.DisplayName,
		AvatarURL:   actor.AvatarURL,
		Message:     text,
		SentAtMs:    nowMs,
	}
	p.Chat = append(p.Chat, msg)
	if len(p.Chat) > 100 {
		p.Chat = append([]ChatMessage(nil), p.Chat[len(p.Chat)-100:]...)
	}
	return msg, nil
}

// ControlInput holds parameters for a party control mutation.
type ControlInput struct {
	Action           string
	PositionMs       *int64
	Track            *protocol.Track
	Queue            []*protocol.Track
	StartIndex       int
	Play             *bool
	Index            *int
	FromIndex        *int
	ToIndex          *int
	SongID           string
	TargetMemberID   string
	MaxMembers       *int
	AutoplayEnabled  *bool
	HostOnlyControl  *bool
}

// ControlOutcome summarizes what changed after applying a control action.
type ControlOutcome struct {
	StateChanged   bool
	QueueChanged   bool
	MembersChanged bool
	KickedMemberID string
	State          StateWire
	Queue          []*protocol.Track
	Members        []MemberView
	HostMemberID   string
	HostOnly       bool
	MaxMembers     int
}

// ApplyControl validates permissions, rate limits, and applies a playback/room mutation.
func (p *Party) ApplyControl(actorID string, in ControlInput) (ControlOutcome, error) {
	nowMs := clock.NowMs()
	p.mu.Lock()
	defer p.mu.Unlock()

	actor := p.Members[actorID]
	if actor == nil {
		return ControlOutcome{}, newPartyError(http.StatusUnauthorized, "not_a_member", "Bukan anggota party.")
	}
	if !actor.ControlBudget.Allow(nowMs) {
		return ControlOutcome{}, newPartyError(http.StatusTooManyRequests, "rate_limited", "Terlalu banyak perintah kontrol.")
	}

	isHost := actorID == p.HostMemberID
	if protocol.RestrictableControlActions[in.Action] && p.HostOnlyControl && !isHost {
		return ControlOutcome{}, newPartyError(http.StatusForbidden, "host_only", "Hanya host yang dapat mengontrol pemutaran.")
	}

	var out ControlOutcome
	lead := int64(p.cfg.JamPlayLeadMs)
	actorPtr := &actorID

	switch in.Action {
	case protocol.ActionPlay:
		if p.State.Track == nil && len(p.State.Queue) == 0 {
			return out, newPartyError(http.StatusConflict, "no_track", "Belum ada lagu di party.")
		}
		if in.PositionMs != nil {
			p.State.PositionMs = clampPos(*in.PositionMs, p.State.Track)
		} else {
			p.State.PositionMs = p.State.PositionAt(nowMs)
		}
		p.State.IsPlaying = true
		p.State.AnchorMs = nowMs + lead
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true

	case protocol.ActionPause:
		if in.PositionMs != nil {
			p.State.PositionMs = clampPos(*in.PositionMs, p.State.Track)
		} else {
			p.State.PositionMs = p.State.PositionAt(nowMs)
		}
		p.State.IsPlaying = false
		p.State.AnchorMs = nowMs
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true

	case protocol.ActionSeek:
		if in.PositionMs == nil {
			return out, newPartyError(http.StatusBadRequest, "missing_position", "positionMs wajib diisi.")
		}
		p.State.PositionMs = clampPos(*in.PositionMs, p.State.Track)
		if p.State.IsPlaying {
			p.State.AnchorMs = nowMs + lead
		} else {
			p.State.AnchorMs = nowMs
		}
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true

	case protocol.ActionSetTrack:
		if in.Track == nil || in.Track.SongID == "" {
			return out, newPartyError(http.StatusBadRequest, "invalid_track", "Track tidak valid.")
		}
		play := true
		if in.Play != nil {
			play = *in.Play
		}
		pos := int64(0)
		if in.PositionMs != nil {
			pos = clampPos(*in.PositionMs, in.Track)
		}
		p.State.Track = in.Track
		p.State.Queue = []*protocol.Track{in.Track}
		p.State.QueueIndex = 0
		p.State.IsPlaying = play
		p.State.PositionMs = pos
		if play {
			p.State.AnchorMs = nowMs + lead
		} else {
			p.State.AnchorMs = nowMs
		}
		p.State.Seq++
		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true
		out.QueueChanged = true

	case protocol.ActionSetQueue:
		if len(in.Queue) > p.cfg.JamMaxQueueLength {
			return out, newPartyError(http.StatusBadRequest, "queue_too_long", "Antrean melebihi batas maksimal.")
		}
		p.State.Queue = cloneQueue(in.Queue)
		if len(p.State.Queue) == 0 {
			p.State.QueueIndex = -1
			p.State.Track = nil
			p.State.IsPlaying = false
			p.State.PositionMs = 0
			p.State.AnchorMs = nowMs
		} else {
			idx := in.StartIndex
			if idx < 0 || idx >= len(p.State.Queue) {
				idx = 0
			}
			p.State.QueueIndex = idx
			p.State.Track = p.State.Queue[idx]
			play := true
			if in.Play != nil {
				play = *in.Play
			}
			p.State.IsPlaying = play
			p.State.PositionMs = 0
			if play {
				p.State.AnchorMs = nowMs + lead
			} else {
				p.State.AnchorMs = nowMs
			}
		}
		p.State.Seq++
		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true
		out.QueueChanged = true

	case protocol.ActionQueueAdd:
		if in.Track == nil || in.Track.SongID == "" {
			return out, newPartyError(http.StatusBadRequest, "invalid_track", "Track tidak valid.")
		}
		if len(p.State.Queue) >= p.cfg.JamMaxQueueLength {
			return out, newPartyError(http.StatusConflict, "queue_full", "Antrean party sudah penuh.")
		}
		insertIdx := len(p.State.Queue)
		if in.Index != nil && *in.Index >= 0 && *in.Index <= len(p.State.Queue) {
			insertIdx = *in.Index
		}
		q := make([]*protocol.Track, 0, len(p.State.Queue)+1)
		q = append(q, p.State.Queue[:insertIdx]...)
		q = append(q, in.Track)
		q = append(q, p.State.Queue[insertIdx:]...)
		p.State.Queue = q
		if p.State.Track == nil {
			p.State.QueueIndex = 0
			p.State.Track = p.State.Queue[0]
			p.State.PositionMs = 0
			p.State.AnchorMs = nowMs
			p.State.Seq++
			out.StateChanged = true
		} else if insertIdx <= p.State.QueueIndex {
			p.State.QueueIndex++
			p.State.Seq++
			out.StateChanged = true
		}
		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.QueueChanged = true

	case protocol.ActionQueueAddBatch:
		if len(in.Queue) == 0 {
			return out, newPartyError(http.StatusBadRequest, "invalid_track", "Daftar track tidak valid.")
		}
		available := p.cfg.JamMaxQueueLength - len(p.State.Queue)
		if available <= 0 {
			return out, newPartyError(http.StatusConflict, "queue_full", "Antrean party sudah penuh.")
		}
		toAdd := in.Queue
		if len(toAdd) > available {
			toAdd = toAdd[:available]
		}
		wasEmpty := p.State.Track == nil && len(p.State.Queue) == 0
		p.State.Queue = append(p.State.Queue, toAdd...)
		if wasEmpty && len(p.State.Queue) > 0 {
			p.State.QueueIndex = 0
			p.State.Track = p.State.Queue[0]
			p.State.PositionMs = 0
			if in.Play != nil && *in.Play {
				p.State.IsPlaying = true
				p.State.AnchorMs = nowMs + lead
			} else {
				p.State.AnchorMs = nowMs
			}
			p.State.Seq++
			out.StateChanged = true
		}
		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.QueueChanged = true

	case protocol.ActionQueueRemove:
		if in.Index == nil {
			return out, newPartyError(http.StatusBadRequest, "missing_index", "index wajib diisi.")
		}
		idx := resolveIndexBySongID(p.State.Queue, *in.Index, in.SongID)
		if idx < 0 || idx >= len(p.State.Queue) {
			return out, newPartyError(http.StatusBadRequest, "invalid_index", "Indeks antrean tidak valid.")
		}
		p.State.Queue = append(p.State.Queue[:idx], p.State.Queue[idx+1:]...)
		if len(p.State.Queue) == 0 {
			p.State.QueueIndex = -1
			p.State.Track = nil
			p.State.IsPlaying = false
			p.State.PositionMs = 0
			p.State.AnchorMs = nowMs
			p.State.Seq++
			out.StateChanged = true
		} else if idx < p.State.QueueIndex {
			p.State.QueueIndex--
			p.State.Seq++
			out.StateChanged = true
		} else if idx == p.State.QueueIndex {
			if p.State.QueueIndex >= len(p.State.Queue) {
				p.State.QueueIndex = len(p.State.Queue) - 1
			}
			p.State.Track = p.State.Queue[p.State.QueueIndex]
			p.State.PositionMs = 0
			if p.State.IsPlaying {
				p.State.AnchorMs = nowMs + lead
			} else {
				p.State.AnchorMs = nowMs
			}
			p.State.Seq++
			out.StateChanged = true
		}
		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.QueueChanged = true

	case protocol.ActionQueueClear:
		if p.State.Track != nil && p.State.QueueIndex >= 0 && p.State.QueueIndex < len(p.State.Queue) {
			p.State.Queue = []*protocol.Track{p.State.Queue[p.State.QueueIndex]}
			p.State.QueueIndex = 0
		} else {
			p.State.Queue = []*protocol.Track{}
			p.State.QueueIndex = -1
		}
		p.State.QueueSeq++
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.QueueChanged = true
		out.StateChanged = true

	case protocol.ActionQueueVote:
		if in.Index == nil {
			return out, newPartyError(http.StatusBadRequest, "missing_index", "index wajib diisi.")
		}
		idx := resolveIndexBySongID(p.State.Queue, *in.Index, in.SongID)
		if idx <= p.State.QueueIndex || idx >= len(p.State.Queue) {
			return out, newPartyError(http.StatusBadRequest, "invalid_vote_index", "Hanya lagu berikutnya di antrean yang dapat diberi vote.")
		}
		track := p.State.Queue[idx]
		foundIdx := -1
		for i, uid := range track.VotedBy {
			if uid == actor.UserID {
				foundIdx = i
				break
			}
		}
		if foundIdx >= 0 {
			track.VotedBy = append(track.VotedBy[:foundIdx], track.VotedBy[foundIdx+1:]...)
		} else {
			track.VotedBy = append(track.VotedBy, actor.UserID)
		}
		track.Votes = len(track.VotedBy)

		upcomingStart := p.State.QueueIndex + 1
		if upcomingStart < len(p.State.Queue) {
			upcoming := p.State.Queue[upcomingStart:]
			sort.SliceStable(upcoming, func(i, j int) bool {
				return upcoming[i].Votes > upcoming[j].Votes
			})
		}

		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.QueueChanged = true

	case protocol.ActionQueueMove:
		if in.FromIndex == nil || in.ToIndex == nil {
			return out, newPartyError(http.StatusBadRequest, "missing_index", "fromIndex dan toIndex wajib diisi.")
		}
		from := resolveIndexBySongID(p.State.Queue, *in.FromIndex, in.SongID)
		to := *in.ToIndex
		if from < 0 || from >= len(p.State.Queue) || to < 0 || to >= len(p.State.Queue) {
			return out, newPartyError(http.StatusBadRequest, "invalid_index", "Indeks perpindahan tidak valid.")
		}
		if from != to {
			item := p.State.Queue[from]
			without := append(append([]*protocol.Track{}, p.State.Queue[:from]...), p.State.Queue[from+1:]...)
			rebuilt := make([]*protocol.Track, 0, len(p.State.Queue))
			rebuilt = append(rebuilt, without[:to]...)
			rebuilt = append(rebuilt, item)
			rebuilt = append(rebuilt, without[to:]...)
			p.State.Queue = rebuilt

			if p.State.QueueIndex == from {
				p.State.QueueIndex = to
			} else if from < p.State.QueueIndex && to >= p.State.QueueIndex {
				p.State.QueueIndex--
			} else if from > p.State.QueueIndex && to <= p.State.QueueIndex {
				p.State.QueueIndex++
			}
			p.State.Seq++
			out.StateChanged = true
		}
		p.State.QueueSeq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.QueueChanged = true

	case protocol.ActionNext:
		if len(p.State.Queue) == 0 {
			return out, newPartyError(http.StatusConflict, "empty_queue", "Antrean kosong.")
		}
		nextIdx := p.State.QueueIndex + 1
		if nextIdx >= len(p.State.Queue) {
			p.State.IsPlaying = false
			p.State.PositionMs = clampPos(1<<50, p.State.Track)
			p.State.AnchorMs = nowMs
		} else {
			p.State.QueueIndex = nextIdx
			p.State.Track = p.State.Queue[nextIdx]
			p.State.PositionMs = 0
			p.State.IsPlaying = true
			p.State.AnchorMs = nowMs + lead
		}
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true

	case protocol.ActionPrevious:
		if len(p.State.Queue) == 0 {
			return out, newPartyError(http.StatusConflict, "empty_queue", "Antrean kosong.")
		}
		if p.State.PositionAt(nowMs) > 3000 || p.State.QueueIndex <= 0 {
			p.State.PositionMs = 0
		} else {
			p.State.QueueIndex--
			p.State.Track = p.State.Queue[p.State.QueueIndex]
			p.State.PositionMs = 0
		}
		if p.State.IsPlaying {
			p.State.AnchorMs = nowMs + lead
		} else {
			p.State.AnchorMs = nowMs
		}
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true

	case protocol.ActionSetAutoplay:
		if in.AutoplayEnabled == nil {
			return out, newPartyError(http.StatusBadRequest, "missing_autoplay", "autoplayEnabled wajib diisi.")
		}
		p.State.AutoplayEnabled = *in.AutoplayEnabled
		p.State.Seq++
		p.State.UpdatedBy = actorPtr
		p.State.UpdatedAtMs = nowMs
		out.StateChanged = true

	case protocol.ActionSetHostOnlyControl:
		if !isHost {
			return out, newPartyError(http.StatusForbidden, "host_only", "Hanya host yang dapat mengubah izin kontrol.")
		}
		if in.HostOnlyControl == nil {
			return out, newPartyError(http.StatusBadRequest, "missing_host_only", "hostOnlyControl wajib diisi.")
		}
		p.HostOnlyControl = *in.HostOnlyControl
		out.MembersChanged = true

	case protocol.ActionSetMaxMembers:
		if !isHost {
			return out, newPartyError(http.StatusForbidden, "host_only", "Hanya host yang dapat mengubah kapasitas party.")
		}
		if in.MaxMembers == nil || *in.MaxMembers < 2 || *in.MaxMembers > 10 {
			return out, newPartyError(http.StatusBadRequest, "invalid_max_members", "maxMembers harus antara 2 sampai 10.")
		}
		if *in.MaxMembers < len(p.Members) {
			return out, newPartyError(http.StatusConflict, "too_many_members", "Kapasitas tidak boleh kurang dari jumlah anggota saat ini.")
		}
		p.MaxMembers = *in.MaxMembers
		out.MembersChanged = true

	case protocol.ActionKick:
		if !isHost {
			return out, newPartyError(http.StatusForbidden, "host_only", "Hanya host yang dapat mengeluarkan anggota.")
		}
		if in.TargetMemberID == "" || in.TargetMemberID == actorID {
			return out, newPartyError(http.StatusBadRequest, "invalid_target", "Target member tidak valid.")
		}
		if _, exists := p.Members[in.TargetMemberID]; !exists {
			return out, newPartyError(http.StatusNotFound, "member_not_found", "Anggota tidak ditemukan.")
		}
		delete(p.Members, in.TargetMemberID)
		p.refreshEmptyLocked(nowMs)
		out.KickedMemberID = in.TargetMemberID
		out.MembersChanged = true

	default:
		return out, newPartyError(http.StatusBadRequest, "unknown_action", "Aksi kontrol tidak dikenal.")
	}

	out.State = p.stateWireLocked()
	out.Queue = cloneQueue(p.State.Queue)
	out.Members = p.membersViewLocked()
	out.HostMemberID = p.HostMemberID
	out.HostOnly = p.HostOnlyControl
	out.MaxMembers = p.MaxMembers
	return out, nil
}

// SweepResult describes cleanups performed during a periodic heartbeat sweep.
type SweepResult struct {
	ExpiredCodes   []string
	GraceRemoved   map[string][]MemberView
	HostChanged    map[string]string
}

// Sweep removes members whose disconnect grace period expired and removes empty/aged parties.
func (s *PartyStore) Sweep(nowMs int64) SweepResult {
	res := SweepResult{
		GraceRemoved: make(map[string][]MemberView),
		HostChanged:  make(map[string]string),
	}

	s.mu.RLock()
	snapshot := make([]*Party, 0, len(s.parties))
	for _, p := range s.parties {
		snapshot = append(snapshot, p)
	}
	s.mu.RUnlock()

	var toDelete []string
	for _, p := range snapshot {
		p.mu.Lock()
		if nowMs-p.CreatedAtMs >= s.cfg.JamPartyMaxAgeMs {
			p.mu.Unlock()
			toDelete = append(toDelete, p.Code)
			continue
		}

		removedAny := false
		oldHost := p.HostMemberID
		for id, m := range p.Members {
			if !m.Connected && m.DisconnectedAtMs != nil && nowMs-*m.DisconnectedAtMs >= s.cfg.JamDisconnectGraceMs {
				delete(p.Members, id)
				removedAny = true
			}
		}
		if removedAny {
			if _, ok := p.Members[p.HostMemberID]; !ok {
				p.HostMemberID = p.pickNextHostLocked()
			}
			p.refreshEmptyLocked(nowMs)
			res.GraceRemoved[p.Code] = p.membersViewLocked()
			if p.HostMemberID != oldHost {
				res.HostChanged[p.Code] = p.HostMemberID
			}
		}

		if len(p.Members) == 0 || (p.EmptySinceMs != nil && nowMs-*p.EmptySinceMs >= s.cfg.JamEmptyPartyTTLMs) {
			p.mu.Unlock()
			toDelete = append(toDelete, p.Code)
			continue
		}
		p.mu.Unlock()
	}

	if len(toDelete) > 0 {
		s.mu.Lock()
		for _, code := range toDelete {
			delete(s.parties, code)
		}
		s.mu.Unlock()
		res.ExpiredCodes = toDelete
	}

	return res
}

func (p *Party) snapshotLocked() PartySnapshot {
	chatCopy := make([]ChatMessage, len(p.Chat))
	copy(chatCopy, p.Chat)
	return PartySnapshot{
		Code:            p.Code,
		HostMemberID:    p.HostMemberID,
		HostOnlyControl: p.HostOnlyControl,
		MaxMembers:      p.MaxMembers,
		CreatedAtMs:     p.CreatedAtMs,
		State:           p.stateWireLocked(),
		Queue:           cloneQueue(p.State.Queue),
		Members:         p.membersViewLocked(),
		Chat:            chatCopy,
	}
}

func (p *Party) stateWireLocked() StateWire {
	return StateWire{
		Track:           p.State.Track,
		QueueIndex:      p.State.QueueIndex,
		QueueLength:     len(p.State.Queue),
		IsPlaying:       p.State.IsPlaying,
		PositionMs:      p.State.PositionMs,
		AnchorMs:        p.State.AnchorMs,
		Seq:             p.State.Seq,
		QueueSeq:        p.State.QueueSeq,
		UpdatedBy:       p.State.UpdatedBy,
		UpdatedAtMs:     p.State.UpdatedAtMs,
		AutoplayEnabled: p.State.AutoplayEnabled,
	}
}

func (p *Party) membersViewLocked() []MemberView {
	out := make([]MemberView, 0, len(p.Members))
	for _, m := range p.Members {
		out = append(out, memberToView(m, p.HostMemberID))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsHost != out[j].IsHost {
			return out[i].IsHost
		}
		return out[i].JoinedAtMs < out[j].JoinedAtMs
	})
	return out
}

func (p *Party) refreshEmptyLocked(nowMs int64) {
	for _, m := range p.Members {
		if m.Connected {
			p.EmptySinceMs = nil
			return
		}
	}
	if p.EmptySinceMs == nil {
		p.EmptySinceMs = &nowMs
	}
}

func (p *Party) pickNextHostLocked() string {
	var best *Member
	for _, m := range p.Members {
		if best == nil {
			best = m
			continue
		}
		if m.Connected != best.Connected {
			if m.Connected {
				best = m
			}
			continue
		}
		if m.JoinedAtMs < best.JoinedAtMs {
			best = m
		}
	}
	if best == nil {
		return ""
	}
	return best.MemberID
}

func memberToView(m *Member, hostID string) MemberView {
	return MemberView{
		MemberID:    m.MemberID,
		UserID:      m.UserID,
		DisplayName: m.DisplayName,
		AvatarURL:   m.AvatarURL,
		IsHost:      m.MemberID == hostID,
		Connected:   m.Connected,
		JoinedAtMs:  m.JoinedAtMs,
	}
}

func resolveIndexBySongID(queue []*protocol.Track, requested int, songID string) int {
	if requested >= 0 && requested < len(queue) && (songID == "" || queue[requested].SongID == songID) {
		return requested
	}
	if songID != "" {
		for i, t := range queue {
			if t.SongID == songID {
				return i
			}
		}
	}
	return requested
}

func cloneQueue(q []*protocol.Track) []*protocol.Track {
	if q == nil {
		return []*protocol.Track{}
	}
	out := make([]*protocol.Track, len(q))
	copy(out, q)
	return out
}

func randomHex(numBytes int) (string, error) {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}
