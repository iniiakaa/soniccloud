package handlers

import (
	"errors"
	"log"
	"net/http"
	"net/mail"
	"strings"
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
	var songsCount, playlistsCount, favoritesCount int
	err := h.db.QueryRow(
		r.Context(),
		`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
		        (SELECT COUNT(*)::int FROM songs WHERE owner_id = u.id),
		        (SELECT COUNT(*)::int FROM playlists WHERE user_id = u.id),
		        (SELECT COUNT(*)::int FROM favorites WHERE user_id = u.id)
		 FROM users u WHERE u.id = $1::uuid`,
		u.ID,
	).Scan(&createdAt, &songsCount, &playlistsCount, &favoritesCount)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat profil.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{
		"user": map[string]any{
			"id":          u.ID,
			"email":       u.Email,
			"displayName": u.DisplayName,
			"role":        u.Role,
			"isActive":    u.IsActive,
			"createdAt":   createdAt,
		},
		"stats": map[string]int{
			"songs":     songsCount,
			"playlists": playlistsCount,
			"favorites": favoritesCount,
		},
	})
}

type updateProfileRequest struct {
	DisplayName     *string `json:"displayName"`
	CurrentPassword *string `json:"currentPassword"`
	NewPassword     *string `json:"newPassword"`
}

// UpdateProfile updates the authenticated user's own displayName and/or password.
func (h *AuthHandler) UpdateProfile(w http.ResponseWriter, r *http.Request) {
	u := auth.CurrentUser(r.Context())
	var req updateProfileRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data profil tidak valid.")
		return
	}

	var curName, curHash string
	if err := h.db.QueryRow(r.Context(), `SELECT display_name, password_hash FROM users WHERE id = $1::uuid`, u.ID).Scan(&curName, &curHash); err != nil {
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

	if _, err := h.db.Exec(
		r.Context(),
		`UPDATE users SET display_name = $1, password_hash = $2, updated_at = NOW() WHERE id = $3::uuid`,
		newName, newHash, u.ID,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memperbarui profil.")
		return
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"updated": true,
		"user": map[string]any{
			"id":          u.ID,
			"email":       u.Email,
			"displayName": newName,
			"role":        u.Role,
		},
	})
}

func isValidEmail(email string) bool {
	if email == "" || strings.ContainsAny(email, " \t\r\n") {
		return false
	}
	parsed, err := mail.ParseAddress(email)
	return err == nil && parsed.Address == email
}
