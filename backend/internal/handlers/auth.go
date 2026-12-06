package handlers

import (
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/httpx"
)

// AuthHandler serves authentication endpoints.
type AuthHandler struct {
	cfg config.Config
	db  *pgxpool.Pool
}

// NewAuthHandler constructs an AuthHandler.
func NewAuthHandler(cfg config.Config, db *pgxpool.Pool) *AuthHandler {
	return &AuthHandler{cfg: cfg, db: db}
}

type registerRequest struct {
	DisplayName string `json:"displayName"`
	Email       string `json:"email"`
	Password    string `json:"password"`
}

// Register creates a new USER account with an Argon2id password hash.
func (h *AuthHandler) Register(w http.ResponseWriter, r *http.Request) {
	var req registerRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Periksa kembali data pendaftaran.")
		return
	}

	req.DisplayName = strings.TrimSpace(req.DisplayName)
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))

	nameLen := utf8.RuneCountInString(req.DisplayName)
	passLen := utf8.RuneCountInString(req.Password)
	if nameLen < 2 || nameLen > 100 || len(req.Email) > 255 || !isValidEmail(req.Email) || passLen < 8 || passLen > 128 {
		httpx.Error(w, http.StatusBadRequest, "Periksa kembali data pendaftaran.")
		return
	}

	var exists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM users WHERE email = $1)`, req.Email).Scan(&exists); err != nil {
		log.Printf("REGISTER_CHECK_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Pendaftaran gagal diproses.")
		return
	}
	if exists {
		httpx.Error(w, http.StatusConflict, "Email sudah terdaftar.")
		return
	}

	id, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Pendaftaran gagal diproses.")
		return
	}
	pwHash, err := auth.HashPassword(req.Password)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Pendaftaran gagal diproses.")
		return
	}

	_, err = h.db.Exec(
		r.Context(),
		`INSERT INTO users (id, email, password_hash, display_name, role, is_active, created_at, updated_at)
		 VALUES ($1::uuid, $2, $3, $4, 'USER', true, NOW(), NOW())`,
		id, req.Email, pwHash, req.DisplayName,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			httpx.Error(w, http.StatusConflict, "Email sudah terdaftar.")
			return
		}
		log.Printf("REGISTER_INSERT_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Pendaftaran gagal diproses.")
		return
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{
		"user": map[string]string{
			"id":          id,
			"email":       req.Email,
			"displayName": req.DisplayName,
		},
	})
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Login authenticates an active user and issues a JWT session cookie + bearer token.
func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	var req loginRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Format login tidak valid.")
		return
	}

	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	if !isValidEmail(req.Email) || req.Password == "" {
		httpx.Error(w, http.StatusBadRequest, "Email dan password wajib diisi.")
		return
	}

	var id, email, pwHash, displayName, role string
	var isActive bool
	err := h.db.QueryRow(
		r.Context(),
		`SELECT id::text, email, password_hash, display_name, role::text, is_active
		 FROM users WHERE email = $1`,
		req.Email,
	).Scan(&id, &email, &pwHash, &displayName, &role, &isActive)
	if err != nil || !isActive {
		httpx.Error(w, http.StatusUnauthorized, "Email atau password salah.")
		return
	}

	ok, err := auth.VerifyPassword(pwHash, req.Password)
	if err != nil || !ok {
		httpx.Error(w, http.StatusUnauthorized, "Email atau password salah.")
		return
	}

	token, err := auth.IssueToken(h.cfg.AuthSecret, id, role, email, displayName)
	if err != nil {
		log.Printf("LOGIN_TOKEN_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal membuat sesi login.")
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     h.cfg.CookieName,
		Value:    token,
		Path:     "/",
		MaxAge:   86400,
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	httpx.JSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{
			"id":          id,
			"email":       email,
			"displayName": displayName,
			"role":        role,
		},
		"token": token,
	})
}

// Logout clears the session cookie.
func (h *AuthHandler) Logout(w http.ResponseWriter, _ *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     h.cfg.CookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	httpx.JSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// Me returns the currently authenticated user.
func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r.Context())
	httpx.JSON(w, http.StatusOK, map[string]any{"user": u})
}

// Profile returns the user's profile details and summary counts.
func (h *AuthHandler) Profile(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r.Context())
	var createdAt string
	var playlistsCount, favoritesCount int
	err := h.db.QueryRow(
		r.Context(),
		`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
		        (SELECT COUNT(*)::int FROM playlists WHERE user_id = u.id),
		        (SELECT COUNT(*)::int FROM favorites WHERE user_id = u.id)
		 FROM users u WHERE u.id = $1::uuid`,
		u.ID,
	).Scan(&createdAt, &playlistsCount, &favoritesCount)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat profil.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{
			"id":              u.ID,
			"email":           u.Email,
			"displayName":     u.DisplayName,
			"role":            u.Role,
			"isActive":        u.IsActive,
			"avatarUrl":       u.AvatarURL,
			"googleConnected": u.GoogleConnected,
			"createdAt":       createdAt,
		},
		"stats": map[string]int{
			"playlists": playlistsCount,
			"favorites": favoritesCount,
		},
	})
}

type updateProfileRequest struct {
	DisplayName     *string `json:"displayName"`
	AvatarURL       *string `json:"avatarUrl"`
	CurrentPassword *string `json:"currentPassword"`
	NewPassword     *string `json:"newPassword"`
}

func validateAvatarURL(raw string) (*string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "http://") {
		if len(trimmed) > 2048 {
			return nil, errors.New("URL foto profil terlalu panjang.")
		}
		return &trimmed, nil
	}
	if strings.HasPrefix(lower, "data:image/jpeg;base64,") ||
		strings.HasPrefix(lower, "data:image/jpg;base64,") ||
		strings.HasPrefix(lower, "data:image/png;base64,") ||
		strings.HasPrefix(lower, "data:image/webp;base64,") {
		if len(trimmed) > 360*1024 {
			return nil, errors.New("Ukuran foto profil terlalu besar (maksimal 350 KB).")
		}
		return &trimmed, nil
	}
	return nil, errors.New("Format foto profil tidak didukung. Gunakan JPG, PNG, WebP, atau URL http(s).")
}

// UpdateProfile updates the authenticated user's own displayName, avatarUrl, and/or password.
func (h *AuthHandler) UpdateProfile(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r.Context())
	var req updateProfileRequest
	if err := httpx.DecodeJSON(w, r, &req, 512*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data profil tidak valid atau ukuran foto terlalu besar.")
		return
	}

	var curName, curHash string
	var curCustomAvatar, curGoogleAvatar *string
	if err := h.db.QueryRow(
		r.Context(),
		`SELECT display_name, password_hash, custom_avatar_url, google_avatar_url FROM users WHERE id = $1::uuid`,
		u.ID,
	).Scan(&curName, &curHash, &curCustomAvatar, &curGoogleAvatar); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat profil.")
		return
	}

	newName := curName
	if req.DisplayName != nil {
		trimmed := strings.TrimSpace(*req.DisplayName)
		if l := utf8.RuneCountInString(trimmed); l < 2 || l > 100 {
			httpx.Error(w, http.StatusBadRequest, "Nama tampilan harus 2–100 karakter.")
			return
		}
		newName = trimmed
	}

	newCustomAvatar := curCustomAvatar
	if req.AvatarURL != nil {
		validated, err := validateAvatarURL(*req.AvatarURL)
		if err != nil {
			httpx.Error(w, http.StatusBadRequest, err.Error())
			return
		}
		newCustomAvatar = validated
	}

	newHash := curHash
	if req.NewPassword != nil && *req.NewPassword != "" {
		if req.CurrentPassword == nil || *req.CurrentPassword == "" {
			httpx.Error(w, http.StatusBadRequest, "Password saat ini wajib diisi untuk mengganti password.")
			return
		}
		ok, err := auth.VerifyPassword(curHash, *req.CurrentPassword)
		if err != nil || !ok {
			httpx.Error(w, http.StatusUnauthorized, "Password saat ini tidak sesuai.")
			return
		}
		if l := utf8.RuneCountInString(*req.NewPassword); l < 8 || l > 128 {
			httpx.Error(w, http.StatusBadRequest, "Password baru harus 8–128 karakter.")
			return
		}
		hashed, hashErr := auth.HashPassword(*req.NewPassword)
		if hashErr != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal memproses password baru.")
			return
		}
		newHash = hashed
	}

	nowEpoch := time.Now().Unix()
	if _, err := h.db.Exec(
		r.Context(),
		`UPDATE users SET display_name = $1, password_hash = $2, custom_avatar_url = $3, updated_at = NOW() WHERE id = $4::uuid`,
		newName, newHash, newCustomAvatar, u.ID,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memperbarui profil.")
		return
	}

	var effectiveAvatar *string
	if newCustomAvatar != nil && strings.HasPrefix(*newCustomAvatar, "data:image/") {
		s := fmt.Sprintf("/api/avatars/%s?v=%d", u.ID, nowEpoch)
		effectiveAvatar = &s
	} else if newCustomAvatar != nil && *newCustomAvatar != "" {
		effectiveAvatar = newCustomAvatar
	} else {
		effectiveAvatar = curGoogleAvatar
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"updated": true,
		"user": map[string]any{
			"id":          u.ID,
			"email":       u.Email,
			"displayName": newName,
			"avatarUrl":   effectiveAvatar,
			"role":        u.Role,
		},
	})
}

// Avatar serves a user's uploaded custom avatar image from PostgreSQL with immutable caching.
func (h *AuthHandler) Avatar(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if !httpx.IsUUID(id) {
		http.NotFound(w, r)
		return
	}
	var raw *string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT custom_avatar_url FROM users WHERE id = $1::uuid AND is_active = true`,
		id,
	).Scan(&raw)
	if err != nil || raw == nil || !strings.HasPrefix(*raw, "data:image/") {
		http.NotFound(w, r)
		return
	}
	meta, b64, ok := strings.Cut(*raw, ";base64,")
	if !ok {
		http.NotFound(w, r)
		return
	}
	mime := strings.TrimPrefix(meta, "data:")
	switch mime {
	case "image/jpeg", "image/jpg":
		mime = "image/jpeg"
	case "image/png", "image/webp":
	default:
		http.NotFound(w, r)
		return
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil || len(data) == 0 {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func isValidEmail(email string) bool {
	if email == "" || strings.ContainsAny(email, " \t\r\n") {
		return false
	}
	parsed, err := mail.ParseAddress(email)
	return err == nil && parsed.Address == email
}
