package handlers

import (
	"errors"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// AdminHandler serves administrator user management endpoints.
type AdminHandler struct {
	db *pgxpool.Pool
}

// NewAdminHandler constructs an AdminHandler.
func NewAdminHandler(db *pgxpool.Pool) *AdminHandler {
	return &AdminHandler{db: db}
}

// Overview returns admin dashboard statistics for users and playlists.
func (h *AdminHandler) Overview(w http.ResponseWriter, r *http.Request) {
	var totalUsers, totalPlaylists int

	if err := h.db.QueryRow(
		r.Context(),
		`SELECT (SELECT COUNT(*)::int FROM users),
		        (SELECT COUNT(*)::int FROM playlists)`,
	).Scan(&totalUsers, &totalPlaylists); err != nil {
		log.Printf("ADMIN_OVERVIEW_COUNT_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat ringkasan admin.")
		return
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"totalUsers":     totalUsers,
		"totalPlaylists": totalPlaylists,
	})
}

type adminUserCountDTO struct {
	Playlists int `json:"playlists"`
	Favorites int `json:"favorites"`
}

type adminUserDTO struct {
	ID          string            `json:"id"`
	Email       string            `json:"email"`
	DisplayName string            `json:"displayName"`
	Role        string            `json:"role"`
	IsActive    bool              `json:"isActive"`
	CreatedAt   time.Time         `json:"createdAt"`
	Count       adminUserCountDTO `json:"_count"`
}

// ListUsers returns up to 200 users with their song and playlist counts, optionally filtered by q.
func (h *AdminHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	var rows pgx.Rows
	var err error

	if q != "" {
		like := "%" + q + "%"
		rows, err = h.db.Query(
			r.Context(),
			`SELECT u.id::text, u.email, u.display_name, u.role::text, u.is_active, u.created_at,
			        (SELECT COUNT(*)::int FROM playlists p WHERE p.user_id = u.id),
			        (SELECT COUNT(*)::int FROM favorites f WHERE f.user_id = u.id)
			 FROM users u
			 WHERE u.email ILIKE $1 OR u.display_name ILIKE $1
			 ORDER BY u.created_at DESC
			 LIMIT 200`,
			like,
		)
	} else {
		rows, err = h.db.Query(
			r.Context(),
			`SELECT u.id::text, u.email, u.display_name, u.role::text, u.is_active, u.created_at,
			        (SELECT COUNT(*)::int FROM playlists p WHERE p.user_id = u.id),
			        (SELECT COUNT(*)::int FROM favorites f WHERE f.user_id = u.id)
			 FROM users u
			 ORDER BY u.created_at DESC
			 LIMIT 200`,
		)
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat pengguna.")
		return
	}
	defer rows.Close()

	users := make([]adminUserDTO, 0)
	for rows.Next() {
		var item adminUserDTO
		if err := rows.Scan(
			&item.ID, &item.Email, &item.DisplayName, &item.Role, &item.IsActive,
			&item.CreatedAt, &item.Count.Playlists, &item.Count.Favorites,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca data pengguna.")
			return
		}
		users = append(users, item)
	}
	httpx.JSON(w, http.StatusOK, users)
}

type createUserRequest struct {
	DisplayName string `json:"displayName"`
	Email       string `json:"email"`
	Password    string `json:"password"`
	Role        string `json:"role"`
	IsActive    *bool  `json:"isActive"`
}

// CreateUser creates a new user account from the admin panel.
func (h *AdminHandler) CreateUser(w http.ResponseWriter, r *http.Request) {
	var req createUserRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data pengguna tidak valid.")
		return
	}

	req.DisplayName = strings.TrimSpace(req.DisplayName)
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	req.Role = strings.ToUpper(strings.TrimSpace(req.Role))
	if req.Role == "" {
		req.Role = "USER"
	}
	isActive := true
	if req.IsActive != nil {
		isActive = *req.IsActive
	}

	nameLen := utf8.RuneCountInString(req.DisplayName)
	passLen := utf8.RuneCountInString(req.Password)
	if nameLen < 2 || nameLen > 100 || len(req.Email) > 255 || !isValidEmail(req.Email) ||
		passLen < 8 || passLen > 128 || (req.Role != "USER" && req.Role != "ADMIN") {
		httpx.Error(w, http.StatusBadRequest, "Periksa kembali nama, email, peran, dan password (min. 8 karakter).")
		return
	}

	id, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal membuat pengguna.")
		return
	}
	pwHash, err := auth.HashPassword(req.Password)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memproses password.")
		return
	}

	var created adminUserDTO
	err = h.db.QueryRow(
		r.Context(),
		`INSERT INTO users (id, email, password_hash, display_name, role, is_active, created_at, updated_at)
		 VALUES ($1::uuid, $2, $3, $4, $5::"Role", $6, NOW(), NOW())
		 RETURNING id::text, email, display_name, role::text, is_active, created_at`,
		id, req.Email, pwHash, req.DisplayName, req.Role, isActive,
	).Scan(&created.ID, &created.Email, &created.DisplayName, &created.Role, &created.IsActive, &created.CreatedAt)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			httpx.Error(w, http.StatusConflict, "Email sudah terdaftar.")
			return
		}
		log.Printf("ADMIN_CREATE_USER_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal membuat pengguna.")
		return
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{"user": created})
}

type updateUserRequest struct {
	DisplayName *string `json:"displayName"`
	Email       *string `json:"email"`
	Role        *string `json:"role"`
	IsActive    *bool   `json:"isActive"`
	Password    *string `json:"password"`
}

// UpdateUser updates an existing user's profile, role, password, or active status.
func (h *AdminHandler) UpdateUser(w http.ResponseWriter, r *http.Request) {
	admin := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Pengguna tidak ditemukan.")
		return
	}

	var req updateUserRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data pembaruan pengguna tidak valid.")
		return
	}

	var curEmail, curName, curRole string
	var curActive bool
	var curHash string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT email, display_name, role::text, is_active, password_hash FROM users WHERE id = $1::uuid`,
		id,
	).Scan(&curEmail, &curName, &curRole, &curActive, &curHash)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "Pengguna tidak ditemukan.")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memperbarui pengguna.")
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

	newEmail := curEmail
	if req.Email != nil {
		trimmed := strings.ToLower(strings.TrimSpace(*req.Email))
		if len(trimmed) > 255 || !isValidEmail(trimmed) {
			httpx.Error(w, http.StatusBadRequest, "Format email tidak valid.")
			return
		}
		newEmail = trimmed
	}

	newRole := curRole
	if req.Role != nil {
		trimmed := strings.ToUpper(strings.TrimSpace(*req.Role))
		if trimmed != "USER" && trimmed != "ADMIN" {
			httpx.Error(w, http.StatusBadRequest, "Peran pengguna harus USER atau ADMIN.")
			return
		}
		if id == admin.ID && trimmed != "ADMIN" {
			httpx.Error(w, http.StatusBadRequest, "Admin tidak dapat menurunkan peran akunnya sendiri.")
			return
		}
		newRole = trimmed
	}

	newActive := curActive
	if req.IsActive != nil {
		if id == admin.ID && !*req.IsActive {
			httpx.Error(w, http.StatusBadRequest, "Admin tidak dapat menonaktifkan akunnya sendiri.")
			return
		}
		newActive = *req.IsActive
	}

	newHash := curHash
	if req.Password != nil && *req.Password != "" {
		if l := utf8.RuneCountInString(*req.Password); l < 8 || l > 128 {
			httpx.Error(w, http.StatusBadRequest, "Password baru harus 8–128 karakter.")
			return
		}
		hashed, hashErr := auth.HashPassword(*req.Password)
		if hashErr != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal memproses password baru.")
			return
		}
		newHash = hashed
	}

	var updated adminUserDTO
	err = h.db.QueryRow(
		r.Context(),
		`UPDATE users
		 SET email = $1, display_name = $2, role = $3::"Role", is_active = $4, password_hash = $5, updated_at = NOW()
		 WHERE id = $6::uuid
		 RETURNING id::text, email, display_name, role::text, is_active, created_at,
		           (SELECT COUNT(*)::int FROM playlists p WHERE p.user_id = users.id),
		           (SELECT COUNT(*)::int FROM favorites f WHERE f.user_id = users.id)`,
		newEmail, newName, newRole, newActive, newHash, id,
	).Scan(
		&updated.ID, &updated.Email, &updated.DisplayName, &updated.Role, &updated.IsActive,
		&updated.CreatedAt, &updated.Count.Playlists, &updated.Count.Favorites,
	)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			httpx.Error(w, http.StatusConflict, "Email sudah digunakan pengguna lain.")
			return
		}
		log.Printf("ADMIN_UPDATE_USER_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memperbarui pengguna.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"updated": true, "user": updated})
}

// DeleteUser removes a user account.
func (h *AdminHandler) DeleteUser(w http.ResponseWriter, r *http.Request) {
	admin := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Pengguna tidak ditemukan.")
		return
	}
	if id == admin.ID {
		httpx.Error(w, http.StatusBadRequest, "Admin tidak dapat menghapus akunnya sendiri.")
		return
	}

	tag, err := h.db.Exec(r.Context(), `DELETE FROM users WHERE id = $1::uuid`, id)
	if err != nil {
		log.Printf("ADMIN_DELETE_USER_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal menghapus pengguna.")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.Error(w, http.StatusNotFound, "Pengguna tidak ditemukan.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
