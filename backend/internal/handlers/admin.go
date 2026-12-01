package handlers

import (
	"context"
	"errors"
	"log"
	"net/http"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
	"soniccloud/backend/internal/storage"
)

// AdminHandler serves administrator moderation, genre, and user management endpoints.
type AdminHandler struct {
	db      *pgxpool.Pool
	storage *storage.Client
}

// NewAdminHandler constructs an AdminHandler.
func NewAdminHandler(db *pgxpool.Pool, store *storage.Client) *AdminHandler {
	return &AdminHandler{db: db, storage: store}
}

type pendingSongDTO struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Artist    string    `json:"artist"`
	Genre     string    `json:"genre"`
	OwnerName string    `json:"ownerName"`
	OwnerMail string    `json:"ownerEmail"`
	CreatedAt time.Time `json:"createdAt"`
}

// Overview returns admin dashboard statistics and the list of PENDING songs.
func (h *AdminHandler) Overview(w http.ResponseWriter, r *http.Request) {
	var totalSongs, totalUsers int
	var totalStorageBytes int64

	if err := h.db.QueryRow(
		r.Context(),
		`SELECT (SELECT COUNT(*)::int FROM songs),
		        (SELECT COUNT(*)::int FROM users),
		        (SELECT COALESCE(SUM(audio_size_bytes), 0)::bigint FROM songs)`,
	).Scan(&totalSongs, &totalUsers, &totalStorageBytes); err != nil {
		log.Printf("ADMIN_OVERVIEW_COUNT_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat ringkasan admin.")
		return
	}

	rows, err := h.db.Query(
		r.Context(),
		`SELECT s.id::text, s.title, s.artist, g.name, u.display_name, u.email, s.created_at
		 FROM songs s
		 JOIN genres g ON g.id = s.genre_id
		 JOIN users u ON u.id = s.owner_id
		 WHERE s.status = 'PENDING'
		 ORDER BY s.created_at ASC`,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat antrean moderasi.")
		return
	}
	defer rows.Close()

	pending := make([]pendingSongDTO, 0)
	for rows.Next() {
		var item pendingSongDTO
		if err := rows.Scan(&item.ID, &item.Title, &item.Artist, &item.Genre, &item.OwnerName, &item.OwnerMail, &item.CreatedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca antrean moderasi.")
			return
		}
		pending = append(pending, item)
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"totalSongs":        totalSongs,
		"totalUsers":        totalUsers,
		"totalStorageBytes": totalStorageBytes,
		"pending":           pending,
	})
}

type moderateSongRequest struct {
	Action string `json:"action"`
	Reason string `json:"reason"`
}

// ModerateSong approves or rejects a PENDING song.
func (h *AdminHandler) ModerateSong(w http.ResponseWriter, r *http.Request) {
	admin := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	var req moderateSongRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Permintaan moderasi tidak valid.")
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if (req.Action != "approve" && req.Action != "reject") || utf8.RuneCountInString(req.Reason) > 1000 {
		httpx.Error(w, http.StatusBadRequest, "Permintaan moderasi tidak valid.")
		return
	}

	var status string
	var audioKeyPtr *string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT status::text, audio_object_key FROM songs WHERE id = $1::uuid`,
		id,
	).Scan(&status, &audioKeyPtr)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Moderasi gagal diproses.")
		return
	}
	if status != "PENDING" {
		httpx.Error(w, http.StatusConflict, "Hanya lagu pending yang dapat dimoderasi.")
		return
	}

	if req.Action == "approve" {
		if audioKeyPtr == nil || *audioKeyPtr == "" {
			httpx.Error(w, http.StatusConflict, "File audio tidak ditemukan.")
			return
		}
		audioKey := *audioKeyPtr
		ext := strings.TrimPrefix(path.Ext(audioKey), ".")
		if ext == "" {
			ext = "mp3"
		}
		newKey := "published/" + id + "." + ext
		if err := h.storage.Move(r.Context(), audioKey, newKey); err != nil {
			log.Printf("MODERATION_MOVE_ERROR: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "Moderasi gagal diproses.")
			return
		}

		_, err := h.db.Exec(
			r.Context(),
			`UPDATE songs
			 SET audio_object_key = $1, status = 'PUBLISHED', moderated_by = $2::uuid,
			     moderated_at = NOW(), published_at = NOW(), rejection_reason = NULL, updated_at = NOW()
			 WHERE id = $3::uuid`,
			newKey, admin.ID, id,
		)
		if err != nil {
			_ = h.storage.Move(context.Background(), newKey, audioKey)
			log.Printf("MODERATION_APPROVE_DB_ERROR: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "Moderasi gagal diproses.")
			return
		}

		httpx.JSON(w, http.StatusOK, map[string]any{
			"song":    map[string]string{"id": id, "status": "PUBLISHED"},
			"message": "Lagu berhasil dipublikasikan.",
		})
		return
	}

	reason := req.Reason
	if reason == "" {
		reason = "Tidak memenuhi ketentuan."
	}
	if _, err := h.db.Exec(
		r.Context(),
		`UPDATE songs
		 SET status = 'REJECTED', moderated_by = $1::uuid, moderated_at = NOW(),
		     rejection_reason = $2, updated_at = NOW()
		 WHERE id = $3::uuid`,
		admin.ID, reason, id,
	); err != nil {
		log.Printf("MODERATION_REJECT_DB_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Moderasi gagal diproses.")
		return
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"song":    map[string]string{"id": id, "status": "REJECTED"},
		"message": "Lagu ditolak.",
	})
}

type adminGenreDTO struct {
	ID          string           `json:"id"`
	Name        string           `json:"name"`
	Description *string          `json:"description"`
	CreatedAt   time.Time        `json:"createdAt"`
	Count       playlistCountDTO `json:"_count"`
}

// ListGenres returns all genres with song counts.
func (h *AdminHandler) ListGenres(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.Query(
		r.Context(),
		`SELECT g.id::text, g.name, g.description, g.created_at, COUNT(s.id)::int
		 FROM genres g
		 LEFT JOIN songs s ON s.genre_id = g.id
		 GROUP BY g.id
		 ORDER BY g.name ASC`,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat genre.")
		return
	}
	defer rows.Close()

	list := make([]adminGenreDTO, 0)
	for rows.Next() {
		var g adminGenreDTO
		if err := rows.Scan(&g.ID, &g.Name, &g.Description, &g.CreatedAt, &g.Count.Songs); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca genre.")
			return
		}
		list = append(list, g)
	}
	httpx.JSON(w, http.StatusOK, list)
}

type createGenreRequest struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// CreateGenre creates a new music genre.
func (h *AdminHandler) CreateGenre(w http.ResponseWriter, r *http.Request) {
	var req createGenreRequest
	if err := httpx.DecodeJSON(w, r, &req, 8*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Nama genre wajib diisi.")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Description = strings.TrimSpace(req.Description)
	if utf8.RuneCountInString(req.Name) < 1 || utf8.RuneCountInString(req.Name) > 100 || utf8.RuneCountInString(req.Description) > 500 {
		httpx.Error(w, http.StatusBadRequest, "Nama genre wajib diisi.")
		return
	}

	id, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal membuat genre.")
		return
	}
	var descPtr *string
	if req.Description != "" {
		descPtr = &req.Description
	}

	var g genreDTO
	err = h.db.QueryRow(
		r.Context(),
		`INSERT INTO genres (id, name, description, created_at)
		 VALUES ($1::uuid, $2, $3, NOW())
		 RETURNING id::text, name, description, created_at`,
		id, req.Name, descPtr,
	).Scan(&g.ID, &g.Name, &g.Description, &g.CreatedAt)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			httpx.Error(w, http.StatusConflict, "Genre sudah ada atau tidak dapat dibuat.")
			return
		}
		httpx.Error(w, http.StatusConflict, "Genre sudah ada atau tidak dapat dibuat.")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]any{"genre": g})
}

// DeleteGenre removes a genre if no songs reference it.
func (h *AdminHandler) DeleteGenre(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Genre tidak ditemukan.")
		return
	}

	tag, err := h.db.Exec(r.Context(), `DELETE FROM genres WHERE id = $1::uuid`, id)
	if err != nil {
		httpx.Error(w, http.StatusConflict, "Genre masih digunakan oleh lagu dan tidak dapat dihapus.")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.Error(w, http.StatusNotFound, "Genre tidak ditemukan.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

type adminUserCountDTO struct {
	Songs     int `json:"songs"`
	Playlists int `json:"playlists"`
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
			        (SELECT COUNT(*)::int FROM songs s WHERE s.owner_id = u.id),
			        (SELECT COUNT(*)::int FROM playlists p WHERE p.user_id = u.id)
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
			        (SELECT COUNT(*)::int FROM songs s WHERE s.owner_id = u.id),
			        (SELECT COUNT(*)::int FROM playlists p WHERE p.user_id = u.id)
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
			&item.CreatedAt, &item.Count.Songs, &item.Count.Playlists,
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
		           (SELECT COUNT(*)::int FROM songs s WHERE s.owner_id = users.id),
		           (SELECT COUNT(*)::int FROM playlists p WHERE p.user_id = users.id)`,
		newEmail, newName, newRole, newActive, newHash, id,
	).Scan(
		&updated.ID, &updated.Email, &updated.DisplayName, &updated.Role, &updated.IsActive,
		&updated.CreatedAt, &updated.Count.Songs, &updated.Count.Playlists,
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

// DeleteUser removes a user account if it has no uploaded songs.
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
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			httpx.Error(w, http.StatusConflict, "Pengguna masih memiliki lagu. Hapus lagu terlebih dahulu atau nonaktifkan akunnya.")
			return
		}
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
