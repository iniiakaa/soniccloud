package handlers

import (
	"log"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// FavoriteHandler serves user favorite song endpoints.
type FavoriteHandler struct {
	db *pgxpool.Pool
}

// NewFavoriteHandler constructs a FavoriteHandler.
func NewFavoriteHandler(db *pgxpool.Pool) *FavoriteHandler {
	return &FavoriteHandler{db: db}
}

type favoriteSongDTO struct {
	ID              string  `json:"id"`
	Title           string  `json:"title"`
	Artist          string  `json:"artist"`
	Album           *string `json:"album"`
	DurationSeconds int     `json:"durationSeconds"`
	SourceType      string  `json:"sourceType"`
	YouTubeVideoID  *string `json:"youtubeVideoId,omitempty"`
	ThumbnailURL    *string `json:"thumbnailUrl,omitempty"`
	Genre           string  `json:"genre"`
	IsFavorite      bool    `json:"isFavorite"`
}

// List returns all published songs saved as favorites by the authenticated user.
func (h *FavoriteHandler) List(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	rows, err := h.db.Query(
		r.Context(),
		`SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds,
		        s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name
		 FROM favorites f
		 JOIN songs s ON s.id = f.song_id
		 JOIN genres g ON g.id = s.genre_id
		 WHERE f.user_id = $1::uuid AND s.status = 'PUBLISHED'
		 ORDER BY f.created_at DESC`,
		user.ID,
	)
	if err != nil {
		log.Printf("FAVORITES_LIST_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat lagu favorit.")
		return
	}
	defer rows.Close()

	items := make([]favoriteSongDTO, 0)
	for rows.Next() {
		var item favoriteSongDTO
		if err := rows.Scan(
			&item.ID, &item.Title, &item.Artist, &item.Album, &item.DurationSeconds,
			&item.SourceType, &item.YouTubeVideoID, &item.ThumbnailURL, &item.Genre,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca lagu favorit.")
			return
		}
		item.IsFavorite = true
		items = append(items, item)
	}
	httpx.JSON(w, http.StatusOK, items)
}

// Add saves a published song into the authenticated user's favorites.
func (h *FavoriteHandler) Add(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	songID := r.PathValue("songId")
	if !httpx.IsUUID(songID) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	var exists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM songs WHERE id = $1::uuid AND status = 'PUBLISHED')`, songID).Scan(&exists); err != nil || !exists {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	if _, err := h.db.Exec(
		r.Context(),
		`INSERT INTO favorites (user_id, song_id, created_at) VALUES ($1::uuid, $2::uuid, NOW())
		 ON CONFLICT (user_id, song_id) DO NOTHING`,
		user.ID, songID,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan favorit.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"favorited": true})
}

// Remove deletes a song from the authenticated user's favorites.
func (h *FavoriteHandler) Remove(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	songID := r.PathValue("songId")
	if !httpx.IsUUID(songID) {
		httpx.JSON(w, http.StatusOK, map[string]bool{"favorited": false})
		return
	}

	if _, err := h.db.Exec(
		r.Context(),
		`DELETE FROM favorites WHERE user_id = $1::uuid AND song_id = $2::uuid`,
		user.ID, songID,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menghapus favorit.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"favorited": false})
}
