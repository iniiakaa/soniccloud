package handlers

import (
	"errors"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// PlaylistHandler serves user playlist CRUD and song membership endpoints.
type PlaylistHandler struct {
	db *pgxpool.Pool
}

// NewPlaylistHandler constructs a PlaylistHandler.
func NewPlaylistHandler(db *pgxpool.Pool) *PlaylistHandler {
	return &PlaylistHandler{db: db}
}

type playlistCountDTO struct {
	Songs int `json:"songs"`
}

type playlistDTO struct {
	ID          string           `json:"id"`
	UserID      string           `json:"userId"`
	Name        string           `json:"name"`
	Description *string          `json:"description"`
	IsPublic    bool             `json:"isPublic"`
	CreatedAt   time.Time        `json:"createdAt"`
	UpdatedAt   time.Time        `json:"updatedAt"`
	Count       playlistCountDTO `json:"_count"`
}

type playlistInput struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	IsPublic    bool   `json:"isPublic"`
}

// List returns the authenticated user's playlists with song counts.
func (h *PlaylistHandler) List(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	rows, err := h.db.Query(
		r.Context(),
		`SELECT p.id::text, p.user_id::text, p.name, p.description, p.is_public,
		        p.created_at, p.updated_at, COUNT(ps.song_id)::int
		 FROM playlists p
		 LEFT JOIN playlist_songs ps ON ps.playlist_id = p.id
		 WHERE p.user_id = $1::uuid
		 GROUP BY p.id
		 ORDER BY p.updated_at DESC`,
		user.ID,
	)
	if err != nil {
		log.Printf("PLAYLISTS_LIST_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat playlist.")
		return
	}
	defer rows.Close()

	list := make([]playlistDTO, 0)
	for rows.Next() {
		var item playlistDTO
		if err := rows.Scan(
			&item.ID, &item.UserID, &item.Name, &item.Description, &item.IsPublic,
			&item.CreatedAt, &item.UpdatedAt, &item.Count.Songs,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca data playlist.")
			return
		}
		list = append(list, item)
	}
	httpx.JSON(w, http.StatusOK, list)
}

// Create creates a new playlist owned by the authenticated user.
func (h *PlaylistHandler) Create(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	var req playlistInput
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Nama playlist wajib diisi.")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Description = strings.TrimSpace(req.Description)
	if utf8.RuneCountInString(req.Name) < 1 || utf8.RuneCountInString(req.Name) > 150 || utf8.RuneCountInString(req.Description) > 1000 {
		httpx.Error(w, http.StatusBadRequest, "Nama playlist wajib diisi.")
		return
	}

	id, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal membuat playlist.")
		return
	}
	var descPtr *string
	if req.Description != "" {
		descPtr = &req.Description
	}

	var p playlistDTO
	err = h.db.QueryRow(
		r.Context(),
		`INSERT INTO playlists (id, user_id, name, description, is_public, created_at, updated_at)
		 VALUES ($1::uuid, $2::uuid, $3, $4, $5, NOW(), NOW())
		 RETURNING id::text, user_id::text, name, description, is_public, created_at, updated_at`,
		id, user.ID, req.Name, descPtr, req.IsPublic,
	).Scan(&p.ID, &p.UserID, &p.Name, &p.Description, &p.IsPublic, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		log.Printf("PLAYLIST_CREATE_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal membuat playlist.")
		return
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{"playlist": p})
}

type playlistSongItemDTO struct {
	ID              string  `json:"id"`
	Title           string  `json:"title"`
	Artist          string  `json:"artist"`
	Album           *string `json:"album"`
	DurationSeconds int     `json:"durationSeconds"`
	SourceType      string  `json:"sourceType"`
	YouTubeVideoID  *string `json:"youtubeVideoId,omitempty"`
	ThumbnailURL    *string `json:"thumbnailUrl,omitempty"`
	Genre           string  `json:"genre"`
	Position        int     `json:"position"`
}

// Get returns a single owned playlist with its ordered published songs.
func (h *PlaylistHandler) Get(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	var p playlistDTO
	err := h.db.QueryRow(
		r.Context(),
		`SELECT id::text, user_id::text, name, description, is_public, created_at, updated_at
		 FROM playlists WHERE id = $1::uuid AND (user_id = $2::uuid OR is_public = true)`,
		id, user.ID,
	).Scan(&p.ID, &p.UserID, &p.Name, &p.Description, &p.IsPublic, &p.CreatedAt, &p.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat playlist.")
		return
	}

	rows, err := h.db.Query(
		r.Context(),
		`SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds,
		        s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name, ps.position
		 FROM playlist_songs ps
		 JOIN songs s ON s.id = ps.song_id
		 JOIN genres g ON g.id = s.genre_id
		 WHERE ps.playlist_id = $1::uuid AND s.status = 'PUBLISHED'
		 ORDER BY ps.position ASC`,
		id,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat lagu playlist.")
		return
	}
	defer rows.Close()

	songs := make([]playlistSongItemDTO, 0)
	for rows.Next() {
		var item playlistSongItemDTO
		if err := rows.Scan(
			&item.ID, &item.Title, &item.Artist, &item.Album, &item.DurationSeconds,
			&item.SourceType, &item.YouTubeVideoID, &item.ThumbnailURL, &item.Genre, &item.Position,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca lagu playlist.")
			return
		}
		songs = append(songs, item)
	}
	p.Count.Songs = len(songs)

	httpx.JSON(w, http.StatusOK, map[string]any{
		"playlist": p,
		"songs":    songs,
	})
}

// Update modifies an owned playlist's name, description, or visibility.
func (h *PlaylistHandler) Update(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	var req playlistInput
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data playlist tidak valid.")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Description = strings.TrimSpace(req.Description)
	if utf8.RuneCountInString(req.Name) < 1 || utf8.RuneCountInString(req.Name) > 150 || utf8.RuneCountInString(req.Description) > 1000 {
		httpx.Error(w, http.StatusBadRequest, "Data playlist tidak valid.")
		return
	}

	var descPtr *string
	if req.Description != "" {
		descPtr = &req.Description
	}

	tag, err := h.db.Exec(
		r.Context(),
		`UPDATE playlists SET name = $1, description = $2, is_public = $3, updated_at = NOW()
		 WHERE id = $4::uuid AND user_id = $5::uuid`,
		req.Name, descPtr, req.IsPublic, id, user.ID,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memperbarui playlist.")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"updated": true})
}

// Delete removes an owned playlist.
func (h *PlaylistHandler) Delete(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	tag, err := h.db.Exec(
		r.Context(),
		`DELETE FROM playlists WHERE id = $1::uuid AND user_id = $2::uuid`,
		id, user.ID,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menghapus playlist.")
		return
	}
	if tag.RowsAffected() == 0 {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

type playlistSongMutation struct {
	SongID string `json:"songId"`
}

// AddSong appends a published song to an owned playlist if not already present.
func (h *PlaylistHandler) AddSong(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	playlistID := r.PathValue("id")
	if !httpx.IsUUID(playlistID) {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	var req playlistSongMutation
	if err := httpx.DecodeJSON(w, r, &req, 8*1024); err != nil || !httpx.IsUUID(req.SongID) {
		httpx.Error(w, http.StatusBadRequest, "Lagu tidak valid.")
		return
	}

	var playlistExists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM playlists WHERE id = $1::uuid AND user_id = $2::uuid)`, playlistID, user.ID).Scan(&playlistExists); err != nil || !playlistExists {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	var songExists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM songs WHERE id = $1::uuid AND status = 'PUBLISHED')`, req.SongID).Scan(&songExists); err != nil || !songExists {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak tersedia.")
		return
	}

	_, err := h.db.Exec(
		r.Context(),
		`INSERT INTO playlist_songs (playlist_id, song_id, position, added_at)
		 SELECT $1::uuid, $2::uuid, COALESCE(MAX(position), 0) + 1, NOW()
		 FROM playlist_songs WHERE playlist_id = $1::uuid
		 ON CONFLICT (playlist_id, song_id) DO NOTHING`,
		playlistID, req.SongID,
	)
	if err != nil {
		log.Printf("PLAYLIST_ADD_SONG_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal menambahkan lagu ke playlist.")
		return
	}
	_, _ = h.db.Exec(r.Context(), `UPDATE playlists SET updated_at = NOW() WHERE id = $1::uuid`, playlistID)
	httpx.JSON(w, http.StatusOK, map[string]bool{"added": true})
}

// RemoveSong removes a song from an owned playlist.
func (h *PlaylistHandler) RemoveSong(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	playlistID := r.PathValue("id")
	if !httpx.IsUUID(playlistID) {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	var req playlistSongMutation
	if err := httpx.DecodeJSON(w, r, &req, 8*1024); err != nil || !httpx.IsUUID(req.SongID) {
		httpx.Error(w, http.StatusBadRequest, "Lagu tidak valid.")
		return
	}

	var playlistExists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM playlists WHERE id = $1::uuid AND user_id = $2::uuid)`, playlistID, user.ID).Scan(&playlistExists); err != nil || !playlistExists {
		httpx.Error(w, http.StatusNotFound, "Playlist tidak ditemukan.")
		return
	}

	if _, err := h.db.Exec(
		r.Context(),
		`DELETE FROM playlist_songs WHERE playlist_id = $1::uuid AND song_id = $2::uuid`,
		playlistID, req.SongID,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menghapus lagu dari playlist.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"removed": true})
}
