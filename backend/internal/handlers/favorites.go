package handlers

import (
	"log"
	"net/http"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// FavoriteHandler serves user favorite Google/YouTube track endpoints.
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
	YouTubeVideoID  string  `json:"youtubeVideoId"`
	ThumbnailURL    string  `json:"thumbnailUrl"`
	Genre           string  `json:"genre"`
	IsFavorite      bool    `json:"isFavorite"`
}

// List returns all favorited Google/YouTube tracks for the authenticated user.
func (h *FavoriteHandler) List(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	rows, err := h.db.Query(
		r.Context(),
		`SELECT f.video_id, f.title, f.artist, f.duration_seconds,
		        COALESCE(f.thumbnail_url, ''), f.genre
		 FROM favorites f
		 WHERE f.user_id = $1::uuid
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
		var videoID string
		if err := rows.Scan(
			&videoID, &item.Title, &item.Artist, &item.DurationSeconds,
			&item.ThumbnailURL, &item.Genre,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca lagu favorit.")
			return
		}
		item.ID = "yt:" + videoID
		item.SourceType = "YOUTUBE"
		item.YouTubeVideoID = videoID
		if item.ThumbnailURL == "" {
			item.ThumbnailURL = "https://i.ytimg.com/vi/" + videoID + "/hqdefault.jpg"
		}
		item.IsFavorite = true
		items = append(items, item)
	}
	httpx.JSON(w, http.StatusOK, items)
}

type favoriteMetaRequest struct {
	Title           string `json:"title"`
	Artist          string `json:"artist"`
	DurationSeconds int    `json:"durationSeconds"`
	ThumbnailURL    string `json:"thumbnailUrl"`
	Genre           string `json:"genre"`
}

// Add saves a Google/YouTube track into the authenticated user's favorites.
func (h *FavoriteHandler) Add(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	videoID := resolveTrackVideoID("", r.PathValue("songId"))
	if videoID == "" {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	var req favoriteMetaRequest
	if r.Body != nil {
		_ = httpx.DecodeJSON(w, r, &req, 16*1024)
	}
	title, artist, dur, thumb, genre := normaliseTrackMeta(videoID, req.Title, req.Artist, req.DurationSeconds, req.ThumbnailURL, req.Genre)

	if _, err := h.db.Exec(
		r.Context(),
		`INSERT INTO favorites (user_id, video_id, title, artist, duration_seconds, thumbnail_url, genre, created_at)
		 VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, NOW())
		 ON CONFLICT (user_id, video_id) DO UPDATE
		 SET title = EXCLUDED.title,
		     artist = EXCLUDED.artist,
		     duration_seconds = GREATEST(favorites.duration_seconds, EXCLUDED.duration_seconds),
		     thumbnail_url = EXCLUDED.thumbnail_url`,
		user.ID, videoID, title, artist, dur, thumb, genre,
	); err != nil {
		log.Printf("FAVORITE_ADD_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan favorit.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"favorited": true})
}

// Remove deletes a track from the authenticated user's favorites.
func (h *FavoriteHandler) Remove(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	videoID := resolveTrackVideoID("", r.PathValue("songId"))
	if videoID == "" {
		httpx.JSON(w, http.StatusOK, map[string]bool{"favorited": false})
		return
	}

	if _, err := h.db.Exec(
		r.Context(),
		`DELETE FROM favorites WHERE user_id = $1::uuid AND video_id = $2`,
		user.ID, videoID,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menghapus favorit.")
		return
	}
	httpx.JSON(w, http.StatusOK, map[string]bool{"favorited": false})
}
