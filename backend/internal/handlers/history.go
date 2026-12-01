package handlers

import (
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// HistoryHandler serves listening history endpoints.
type HistoryHandler struct {
	db *pgxpool.Pool
}

// NewHistoryHandler constructs a HistoryHandler.
func NewHistoryHandler(db *pgxpool.Pool) *HistoryHandler {
	return &HistoryHandler{db: db}
}

type historySongDTO struct {
	ID              string  `json:"id"`
	Title           string  `json:"title"`
	Artist          string  `json:"artist"`
	DurationSeconds int     `json:"durationSeconds"`
	Status          string  `json:"status"`
	SourceType      string  `json:"sourceType"`
	YouTubeVideoID  *string `json:"youtubeVideoId,omitempty"`
	ThumbnailURL    *string `json:"thumbnailUrl,omitempty"`
	Genre           string  `json:"genre"`
}

type historyEntryDTO struct {
	ID              string         `json:"id"`
	ListenedSeconds int            `json:"listenedSeconds"`
	ListenedAt      time.Time      `json:"listenedAt"`
	Song            historySongDTO `json:"song"`
}

// List returns up to 100 recent listening history records for the authenticated user.
func (h *HistoryHandler) List(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	rows, err := h.db.Query(
		r.Context(),
		`SELECT lh.id::text, lh.listened_seconds, lh.listened_at,
		        s.id::text, s.title, s.artist, s.duration_seconds, s.status::text,
		        s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name
		 FROM listening_history lh
		 JOIN songs s ON s.id = lh.song_id
		 JOIN genres g ON g.id = s.genre_id
		 WHERE lh.user_id = $1::uuid
		 ORDER BY lh.listened_at DESC
		 LIMIT 100`,
		user.ID,
	)
	if err != nil {
		log.Printf("HISTORY_LIST_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat riwayat pemutaran.")
		return
	}
	defer rows.Close()

	entries := make([]historyEntryDTO, 0)
	for rows.Next() {
		var item historyEntryDTO
		if err := rows.Scan(
			&item.ID, &item.ListenedSeconds, &item.ListenedAt,
			&item.Song.ID, &item.Song.Title, &item.Song.Artist, &item.Song.DurationSeconds,
			&item.Song.Status, &item.Song.SourceType, &item.Song.YouTubeVideoID, &item.Song.ThumbnailURL, &item.Song.Genre,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca riwayat pemutaran.")
			return
		}
		entries = append(entries, item)
	}
	httpx.JSON(w, http.StatusOK, entries)
}

type recordHistoryRequest struct {
	SongID          string `json:"songId"`
	ListenedSeconds int    `json:"listenedSeconds"`
}

// Record logs a listening history entry for a published song.
func (h *HistoryHandler) Record(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	var req recordHistoryRequest
	if err := httpx.DecodeJSON(w, r, &req, 8*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data riwayat tidak valid.")
		return
	}
	if !httpx.IsUUID(req.SongID) || req.ListenedSeconds < 0 || req.ListenedSeconds > 86400 {
		httpx.Error(w, http.StatusBadRequest, "Data riwayat tidak valid.")
		return
	}

	var exists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM songs WHERE id = $1::uuid AND status = 'PUBLISHED')`, req.SongID).Scan(&exists); err != nil || !exists {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak tersedia.")
		return
	}

	id, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan riwayat.")
		return
	}

	if _, err := h.db.Exec(
		r.Context(),
		`INSERT INTO listening_history (id, user_id, song_id, listened_seconds, listened_at)
		 VALUES ($1::uuid, $2::uuid, $3::uuid, $4, NOW())`,
		id, user.ID, req.SongID, req.ListenedSeconds,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan riwayat.")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]bool{"saved": true})
}
