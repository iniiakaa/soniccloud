package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/httpx"
)

const googleStateCookieName = "soniccloud_oauth_state"

// GoogleAuthHandler handles Google OAuth 2.0 login and Google YouTube Data API endpoints.
type GoogleAuthHandler struct {
	cfg  config.Config
	db   *pgxpool.Pool
	http *http.Client
}

// NewGoogleAuthHandler constructs a GoogleAuthHandler.
func NewGoogleAuthHandler(cfg config.Config, db *pgxpool.Pool) *GoogleAuthHandler {
	return &GoogleAuthHandler{
		cfg: cfg,
		db:  db,
		http: &http.Client{
			Timeout: 12 * time.Second,
		},
	}
}

func (h *GoogleAuthHandler) isConfigured() bool {
	return h.cfg.GoogleClientID != "" && h.cfg.GoogleClientSecret != ""
}

func (h *GoogleAuthHandler) resolveRedirectURI(r *http.Request) string {
	if h.cfg.GoogleRedirectURL != "" {
		return h.cfg.GoogleRedirectURL
	}
	origin := strings.TrimRight(strings.TrimSpace(h.cfg.FrontendOrigin), "/")
	if origin != "" && !strings.Contains(origin, "localhost") && !strings.Contains(origin, "127.0.0.1") {
		return origin + "/api/auth/google/callback"
	}
	host := firstForwardedValue(r.Header.Get("X-Forwarded-Host"))
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if host != "" && !strings.HasSuffix(host, ".railway.internal") && !strings.HasPrefix(host, "127.0.0.1:") && !strings.HasPrefix(host, "localhost:8000") {
		proto := firstForwardedValue(r.Header.Get("X-Forwarded-Proto"))
		if proto == "" {
			if r.TLS != nil || strings.HasPrefix(origin, "https://") {
				proto = "https"
			} else {
				proto = "http"
			}
		}
		return fmt.Sprintf("%s://%s/api/auth/google/callback", proto, host)
	}
	if origin != "" {
		return origin + "/api/auth/google/callback"
	}
	return "http://localhost:3000/api/auth/google/callback"
}

func firstForwardedValue(raw string) string {
	val := strings.TrimSpace(raw)
	if val == "" {
		return ""
	}
	if first, _, ok := strings.Cut(val, ","); ok {
		return strings.TrimSpace(first)
	}
	return val
}

// Status handles GET /api/auth/google/status.
func (h *GoogleAuthHandler) Status(w http.ResponseWriter, r *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]any{
		"enabled":     h.isConfigured(),
		"redirectUri": h.resolveRedirectURI(r),
	})
}

// Begin handles GET /api/auth/google and redirects the user to Google's OAuth 2.0 consent screen.
func (h *GoogleAuthHandler) Begin(w http.ResponseWriter, r *http.Request) {
	if !h.isConfigured() {
		http.Redirect(w, r, "/login?error=google_not_configured", http.StatusFound)
		return
	}

	state, err := httpx.NewUUID()
	if err != nil {
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     googleStateCookieName,
		Value:    state,
		Path:     "/",
		MaxAge:   600,
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	q := url.Values{}
	q.Set("client_id", h.cfg.GoogleClientID)
	q.Set("redirect_uri", h.resolveRedirectURI(r))
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile https://www.googleapis.com/auth/youtube.readonly")
	q.Set("access_type", "offline")
	q.Set("include_granted_scopes", "true")
	q.Set("prompt", "consent select_account")
	q.Set("state", state)

	http.Redirect(w, r, "https://accounts.google.com/o/oauth2/v2/auth?"+q.Encode(), http.StatusFound)
}

// Callback handles GET /api/auth/google/callback, exchanges the authorization code,
// upserts the user, stores Google tokens, and issues a SonicCloud session cookie.
func (h *GoogleAuthHandler) Callback(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     googleStateCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	if !h.isConfigured() {
		http.Redirect(w, r, "/login?error=google_not_configured", http.StatusFound)
		return
	}
	if r.URL.Query().Get("error") != "" {
		http.Redirect(w, r, "/login?error=google_denied", http.StatusFound)
		return
	}

	code := strings.TrimSpace(r.URL.Query().Get("code"))
	state := strings.TrimSpace(r.URL.Query().Get("state"))
	stateCookie, err := r.Cookie(googleStateCookieName)
	if err != nil || state == "" || stateCookie.Value != state || code == "" {
		http.Redirect(w, r, "/login?error=google_state", http.StatusFound)
		return
	}

	tok, err := h.exchangeCode(r.Context(), code, h.resolveRedirectURI(r))
	if err != nil {
		log.Printf("GOOGLE_TOKEN_EXCHANGE_ERROR: %v", err)
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	}

	info, err := h.fetchUserInfo(r.Context(), tok.AccessToken)
	if err != nil || info.Sub == "" || info.Email == "" {
		log.Printf("GOOGLE_USERINFO_ERROR: %v", err)
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	}

	email := strings.ToLower(strings.TrimSpace(info.Email))
	displayName := strings.TrimSpace(info.Name)
	if displayName == "" {
		displayName = strings.Split(email, "@")[0]
	}
	displayName = truncateRunes(displayName, 100)
	avatarURL := strings.TrimSpace(info.Picture)
	expiresAt := time.Now().Add(time.Duration(max(tok.ExpiresIn, 300)) * time.Second)

	var userID, role, currentName string
	var isActive bool
	err = h.db.QueryRow(
		r.Context(),
		`SELECT id::text, role::text, is_active, display_name FROM users WHERE google_sub = $1 OR email = $2 LIMIT 1`,
		info.Sub, email,
	).Scan(&userID, &role, &isActive, &currentName)

	encAccess, encErr := auth.EncryptSecret(h.cfg.TokenEncKey, tok.AccessToken)
	if encErr != nil {
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	}
	encRefresh, encErr := auth.EncryptSecret(h.cfg.TokenEncKey, tok.RefreshToken)
	if encErr != nil {
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	}

	if errors.Is(err, pgx.ErrNoRows) {
		userID, err = httpx.NewUUID()
		if err != nil {
			http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
			return
		}
		role = "USER"
		isActive = true
		_, err = h.db.Exec(
			r.Context(),
			`INSERT INTO users (
				id, email, password_hash, display_name, role, is_active,
				google_sub, google_avatar_url, google_access_token, google_refresh_token, google_token_expires_at,
				created_at, updated_at
			) VALUES ($1::uuid, $2, '!google-oauth!', $3, 'USER', true, $4, NULLIF($5, ''), $6, NULLIF($7, ''), $8, NOW(), NOW())`,
			userID, email, displayName, info.Sub, avatarURL, encAccess, encRefresh, expiresAt,
		)
		if err != nil {
			log.Printf("GOOGLE_USER_INSERT_ERROR: %v", err)
			http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
			return
		}
	} else if err != nil {
		log.Printf("GOOGLE_USER_LOOKUP_ERROR: %v", err)
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	} else {
		if !isActive {
			http.Redirect(w, r, "/login?error=account_disabled", http.StatusFound)
			return
		}
		if currentName != "" {
			displayName = currentName
		}
		_, err = h.db.Exec(
			r.Context(),
			`UPDATE users
			 SET google_sub = $1,
			     google_avatar_url = COALESCE(NULLIF($2, ''), google_avatar_url),
			     google_access_token = $3,
			     google_refresh_token = COALESCE(NULLIF($4, ''), google_refresh_token),
			     google_token_expires_at = $5,
			     display_name = COALESCE(NULLIF(display_name, ''), $6),
			     updated_at = NOW()
			 WHERE id = $7::uuid`,
			info.Sub, avatarURL, encAccess, encRefresh, expiresAt, displayName, userID,
		)
		if err != nil {
			log.Printf("GOOGLE_USER_UPDATE_ERROR: %v", err)
			http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
			return
		}
	}

	sessionJWT, err := auth.IssueToken(h.cfg.AuthSecret, userID, role, email, displayName)
	if err != nil {
		http.Redirect(w, r, "/login?error=google_failed", http.StatusFound)
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     h.cfg.CookieName,
		Value:    sessionJWT,
		Path:     "/",
		MaxAge:   86400,
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	http.Redirect(w, r, "/", http.StatusFound)
}

type googleTokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
}

func (h *GoogleAuthHandler) exchangeCode(ctx context.Context, code, redirectURI string) (googleTokenResponse, error) {
	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", h.cfg.GoogleClientID)
	form.Set("client_secret", h.cfg.GoogleClientSecret)
	form.Set("redirect_uri", redirectURI)
	form.Set("grant_type", "authorization_code")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
	if err != nil {
		return googleTokenResponse{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := h.http.Do(req)
	if err != nil {
		return googleTokenResponse{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return googleTokenResponse{}, fmt.Errorf("google token status %d", resp.StatusCode)
	}
	var out googleTokenResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&out); err != nil {
		return googleTokenResponse{}, err
	}
	if out.AccessToken == "" {
		return googleTokenResponse{}, errors.New("empty access token")
	}
	return out, nil
}

type googleUserInfo struct {
	Sub     string `json:"sub"`
	Email   string `json:"email"`
	Name    string `json:"name"`
	Picture string `json:"picture"`
}

func (h *GoogleAuthHandler) fetchUserInfo(ctx context.Context, accessToken string) (googleUserInfo, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://openidconnect.googleapis.com/v1/userinfo", nil)
	if err != nil {
		return googleUserInfo{}, err
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)

	resp, err := h.http.Do(req)
	if err != nil {
		return googleUserInfo{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return googleUserInfo{}, fmt.Errorf("userinfo status %d", resp.StatusCode)
	}
	var out googleUserInfo
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&out); err != nil {
		return googleUserInfo{}, err
	}
	return out, nil
}

func (h *GoogleAuthHandler) ensureAccessToken(ctx context.Context, userID string) (string, bool) {
	var accessPtr, refreshPtr *string
	var expiresAt *time.Time
	err := h.db.QueryRow(
		ctx,
		`SELECT google_access_token, google_refresh_token, google_token_expires_at FROM users WHERE id = $1::uuid`,
		userID,
	).Scan(&accessPtr, &refreshPtr, &expiresAt)
	if err != nil || accessPtr == nil || *accessPtr == "" {
		return "", false
	}

	accessToken, err := auth.DecryptSecret(h.cfg.TokenEncKey, *accessPtr)
	if err != nil || accessToken == "" {
		return "", false
	}

	if expiresAt == nil || time.Until(*expiresAt) > time.Minute {
		return accessToken, true
	}

	refreshToken := ""
	if refreshPtr != nil && *refreshPtr != "" {
		if dec, decErr := auth.DecryptSecret(h.cfg.TokenEncKey, *refreshPtr); decErr == nil {
			refreshToken = dec
		}
	}
	if refreshToken == "" || !h.isConfigured() {
		return accessToken, true
	}

	form := url.Values{}
	form.Set("client_id", h.cfg.GoogleClientID)
	form.Set("client_secret", h.cfg.GoogleClientSecret)
	form.Set("refresh_token", refreshToken)
	form.Set("grant_type", "refresh_token")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
	if err != nil {
		return accessToken, true
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := h.http.Do(req)
	if err != nil {
		return accessToken, true
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return accessToken, false
	}
	var tok googleTokenResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&tok); err != nil || tok.AccessToken == "" {
		return accessToken, false
	}
	newExp := time.Now().Add(time.Duration(max(tok.ExpiresIn, 300)) * time.Second)
	encNewAccess, encErr := auth.EncryptSecret(h.cfg.TokenEncKey, tok.AccessToken)
	if encErr == nil {
		_, _ = h.db.Exec(
			ctx,
			`UPDATE users SET google_access_token = $1, google_token_expires_at = $2, updated_at = NOW() WHERE id = $3::uuid`,
			encNewAccess, newExp, userID,
		)
	}
	return tok.AccessToken, true
}

// YouTubePlaylistSummaryDTO represents a playlist from the authenticated user's Google/YouTube account.
type YouTubePlaylistSummaryDTO struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	Description  string `json:"description"`
	ItemCount    int    `json:"itemCount"`
	ThumbnailURL string `json:"thumbnailUrl"`
}

// ListMyPlaylists handles GET /api/google/youtube/playlists.
func (h *GoogleAuthHandler) ListMyPlaylists(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	token, ok := h.ensureAccessToken(r.Context(), user.ID)
	if !ok {
		httpx.JSON(w, http.StatusOK, map[string]any{
			"connected": false,
			"playlists": []YouTubePlaylistSummaryDTO{},
		})
		return
	}

	req, err := http.NewRequestWithContext(
		r.Context(),
		http.MethodGet,
		"https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25",
		nil,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat playlist Google.")
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := h.http.Do(req)
	if err != nil {
		httpx.Error(w, http.StatusBadGateway, "Tidak dapat menghubungi YouTube API.")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		httpx.JSON(w, http.StatusOK, map[string]any{
			"connected": false,
			"playlists": []YouTubePlaylistSummaryDTO{},
		})
		return
	}
	if resp.StatusCode != http.StatusOK {
		log.Printf("YT_PLAYLISTS_API_ERROR: status=%d", resp.StatusCode)
		httpx.JSON(w, http.StatusOK, map[string]any{
			"connected": true,
			"playlists": []YouTubePlaylistSummaryDTO{},
		})
		return
	}

	var parsed struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title       string                       `json:"title"`
				Description string                       `json:"description"`
				Thumbnails  map[string]map[string]any    `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				ItemCount int `json:"itemCount"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&parsed); err != nil {
		httpx.Error(w, http.StatusBadGateway, "Gagal membaca data playlist Google.")
		return
	}

	out := make([]YouTubePlaylistSummaryDTO, 0, len(parsed.Items))
	for _, it := range parsed.Items {
		out = append(out, YouTubePlaylistSummaryDTO{
			ID:           it.ID,
			Title:        it.Snippet.Title,
			Description:  it.Snippet.Description,
			ItemCount:    it.ContentDetails.ItemCount,
			ThumbnailURL: pickBestThumbnail(it.Snippet.Thumbnails),
		})
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"connected": true,
		"playlists": out,
	})
}

// GetMyPlaylistItems handles GET /api/google/youtube/playlists/{id}.
func (h *GoogleAuthHandler) GetMyPlaylistItems(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	playlistID := strings.TrimSpace(r.PathValue("id"))
	if playlistID == "" {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	token, ok := h.ensureAccessToken(r.Context(), user.ID)
	if !ok {
		httpx.Error(w, http.StatusUnauthorized, "Hubungkan akun Google terlebih dahulu.")
		return
	}

	// Fetch playlist header metadata
	metaReq, _ := http.NewRequestWithContext(
		r.Context(),
		http.MethodGet,
		"https://www.googleapis.com/youtube/v3/playlists?part=snippet&id="+url.QueryEscape(playlistID),
		nil,
	)
	metaReq.Header.Set("Authorization", "Bearer "+token)
	var meta YouTubePlaylistSummaryDTO
	meta.ID = playlistID
	if metaResp, err := h.http.Do(metaReq); err == nil {
		defer metaResp.Body.Close()
		if metaResp.StatusCode == http.StatusOK {
			var mp struct {
				Items []struct {
					ID      string `json:"id"`
					Snippet struct {
						Title       string                    `json:"title"`
						Description string                    `json:"description"`
						Thumbnails  map[string]map[string]any `json:"thumbnails"`
					} `json:"snippet"`
				} `json:"items"`
			}
			if json.NewDecoder(io.LimitReader(metaResp.Body, 512*1024)).Decode(&mp) == nil && len(mp.Items) > 0 {
				meta.Title = mp.Items[0].Snippet.Title
				meta.Description = mp.Items[0].Snippet.Description
				meta.ThumbnailURL = pickBestThumbnail(mp.Items[0].Snippet.Thumbnails)
			}
		}
	}

	itemsReq, err := http.NewRequestWithContext(
		r.Context(),
		http.MethodGet,
		"https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId="+url.QueryEscape(playlistID),
		nil,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat isi playlist Google.")
		return
	}
	itemsReq.Header.Set("Authorization", "Bearer "+token)

	resp, err := h.http.Do(itemsReq)
	if err != nil {
		httpx.Error(w, http.StatusBadGateway, "Tidak dapat menghubungi YouTube API.")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		httpx.Error(w, http.StatusBadGateway, "Gagal memuat lagu dari playlist Google.")
		return
	}

	var parsed struct {
		Items []struct {
			Snippet struct {
				Title                   string                    `json:"title"`
				VideoOwnerChannelTitle  string                    `json:"videoOwnerChannelTitle"`
				ChannelTitle            string                    `json:"channelTitle"`
				Thumbnails              map[string]map[string]any `json:"thumbnails"`
				ResourceID              struct {
					VideoID string `json:"videoId"`
				} `json:"resourceId"`
			} `json:"snippet"`
			ContentDetails struct {
				VideoID string `json:"videoId"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&parsed); err != nil {
		httpx.Error(w, http.StatusBadGateway, "Gagal membaca lagu playlist Google.")
		return
	}

	songs := make([]GoogleSongDTO, 0, len(parsed.Items))
	videoIDs := make([]string, 0, len(parsed.Items))
	for _, it := range parsed.Items {
		vid := it.ContentDetails.VideoID
		if vid == "" {
			vid = it.Snippet.ResourceID.VideoID
		}
		if !ytVideoIDRegex.MatchString(vid) {
			continue
		}
		artist := strings.TrimSpace(strings.TrimSuffix(it.Snippet.VideoOwnerChannelTitle, " - Topic"))
		if artist == "" {
			artist = strings.TrimSpace(it.Snippet.ChannelTitle)
		}
		if artist == "" {
			artist = "YouTube Music"
		}
		thumb := pickBestThumbnail(it.Snippet.Thumbnails)
		if thumb == "" {
			thumb = "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg"
		}
		videoIDs = append(videoIDs, vid)
		songs = append(songs, GoogleSongDTO{
			ID:             "yt:" + vid,
			Title:          it.Snippet.Title,
			Artist:         artist,
			Genre:          "Playlist Google",
			SourceType:     "YOUTUBE",
			YouTubeVideoID: vid,
			ThumbnailURL:   thumb,
		})
	}

	durations := h.fetchVideoDurations(r.Context(), token, videoIDs)
	for i := range songs {
		if d, ok := durations[songs[i].YouTubeVideoID]; ok {
			songs[i].DurationSeconds = d
		}
	}

	if meta.Title == "" {
		meta.Title = "Playlist YouTube"
	}
	meta.ItemCount = len(songs)
	httpx.JSON(w, http.StatusOK, map[string]any{
		"playlist": meta,
		"songs":    songs,
	})
}

// ListMyLikedVideos handles GET /api/google/youtube/liked.
func (h *GoogleAuthHandler) ListMyLikedVideos(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	token, ok := h.ensureAccessToken(r.Context(), user.ID)
	if !ok {
		httpx.JSON(w, http.StatusOK, map[string]any{
			"connected": false,
			"songs":     []GoogleSongDTO{},
		})
		return
	}

	req, err := http.NewRequestWithContext(
		r.Context(),
		http.MethodGet,
		"https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&myRating=like&maxResults=25",
		nil,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat video disukai.")
		return
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := h.http.Do(req)
	if err != nil {
		httpx.Error(w, http.StatusBadGateway, "Tidak dapat menghubungi YouTube API.")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized {
		httpx.JSON(w, http.StatusOK, map[string]any{
			"connected": false,
			"songs":     []GoogleSongDTO{},
		})
		return
	}
	if resp.StatusCode != http.StatusOK {
		httpx.JSON(w, http.StatusOK, map[string]any{
			"connected": true,
			"songs":     []GoogleSongDTO{},
		})
		return
	}

	var parsed struct {
		Items []struct {
			ID      string `json:"id"`
			Snippet struct {
				Title        string                    `json:"title"`
				ChannelTitle string                    `json:"channelTitle"`
				Thumbnails   map[string]map[string]any `json:"thumbnails"`
			} `json:"snippet"`
			ContentDetails struct {
				Duration string `json:"duration"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&parsed); err != nil {
		httpx.Error(w, http.StatusBadGateway, "Gagal membaca lagu disukai Google.")
		return
	}

	songs := make([]GoogleSongDTO, 0, len(parsed.Items))
	for _, it := range parsed.Items {
		if !ytVideoIDRegex.MatchString(it.ID) {
			continue
		}
		thumb := pickBestThumbnail(it.Snippet.Thumbnails)
		if thumb == "" {
			thumb = "https://i.ytimg.com/vi/" + it.ID + "/hqdefault.jpg"
		}
		artist := strings.TrimSpace(strings.TrimSuffix(it.Snippet.ChannelTitle, " - Topic"))
		if artist == "" {
			artist = "YouTube Music"
		}
		songs = append(songs, GoogleSongDTO{
			ID:              "yt:" + it.ID,
			Title:           it.Snippet.Title,
			Artist:          artist,
			DurationSeconds: ParseISO8601Duration(it.ContentDetails.Duration),
			Genre:           "YouTube Liked",
			SourceType:      "YOUTUBE",
			YouTubeVideoID:  it.ID,
			ThumbnailURL:    thumb,
			IsFavorite:      true,
		})
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"connected": true,
		"songs":     songs,
	})
}

func (h *GoogleAuthHandler) fetchVideoDurations(ctx context.Context, token string, videoIDs []string) map[string]int {
	out := make(map[string]int)
	if len(videoIDs) == 0 {
		return out
	}
	if len(videoIDs) > 50 {
		videoIDs = videoIDs[:50]
	}
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodGet,
		"https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id="+url.QueryEscape(strings.Join(videoIDs, ",")),
		nil,
	)
	if err != nil {
		return out
	}
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := h.http.Do(req)
	if err != nil {
		return out
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return out
	}
	var parsed struct {
		Items []struct {
			ID             string `json:"id"`
			ContentDetails struct {
				Duration string `json:"duration"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if json.NewDecoder(io.LimitReader(resp.Body, 512*1024)).Decode(&parsed) == nil {
		for _, it := range parsed.Items {
			out[it.ID] = ParseISO8601Duration(it.ContentDetails.Duration)
		}
	}
	return out
}

func pickBestThumbnail(thumbs map[string]map[string]any) string {
	for _, key := range []string{"maxres", "standard", "high", "medium", "default"} {
		if m, ok := thumbs[key]; ok {
			if u, ok := m["url"].(string); ok && strings.HasPrefix(u, "http") {
				return u
			}
		}
	}
	return ""
}

// ParseISO8601Duration parses YouTube API ISO-8601 durations like "PT3M45S" into seconds.
func ParseISO8601Duration(iso string) int {
	if !strings.HasPrefix(iso, "PT") {
		return 0
	}
	s := strings.TrimPrefix(iso, "PT")
	total := 0
	numBuf := strings.Builder{}
	for _, r := range s {
		if r >= '0' && r <= '9' {
			numBuf.WriteRune(r)
			continue
		}
		if numBuf.Len() == 0 {
			continue
		}
		n, err := strconv.Atoi(numBuf.String())
		numBuf.Reset()
		if err != nil {
			continue
		}
		switch r {
		case 'H':
			total += n * 3600
		case 'M':
			total += n * 60
		case 'S':
			total += n
		}
	}
	return total
}
