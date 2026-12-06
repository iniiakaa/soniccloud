package handlers

import (
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// HistoryHandler serves listening history endpoints for Google/YouTube tracks.
type HistoryHandler struct {
	db *pgxpool.Pool
}

// NewHistoryHandler constructs a HistoryHandler.
func NewHistoryHandler(db *pgxpool.Pool) *HistoryHandler {
	return &HistoryHandler{db: db}
}

type historySongDTO struct {
	ID              string `json:"id"`
	Title           string `json:"title"`
	Artist          string `json:"artist"`
	DurationSeconds int    `json:"durationSeconds"`
	Status          string `json:"status"`
	SourceType      string `json:"sourceType"`
	YouTubeVideoID  string `json:"youtubeVideoId"`
	ThumbnailURL    string `json:"thumbnailUrl"`
	Genre           string `json:"genre"`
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
		        lh.video_id, lh.title, lh.artist, lh.duration_seconds,
		        COALESCE(lh.thumbnail_url, ''), lh.genre
		 FROM listening_history lh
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
		var videoID string
		if err := rows.Scan(
			&item.ID, &item.ListenedSeconds, &item.ListenedAt,
			&videoID, &item.Song.Title, &item.Song.Artist, &item.Song.DurationSeconds,
			&item.Song.ThumbnailURL, &item.Song.Genre,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca riwayat pemutaran.")
			return
		}
		item.Song.ID = "yt:" + videoID
		item.Song.Status = "PUBLISHED"
		item.Song.SourceType = "YOUTUBE"
		item.Song.YouTubeVideoID = videoID
		if item.Song.ThumbnailURL == "" {
			item.Song.ThumbnailURL = "https://i.ytimg.com/vi/" + videoID + "/hqdefault.jpg"
		}
		entries = append(entries, item)
	}
	httpx.JSON(w, http.StatusOK, entries)
}

type recordHistoryRequest struct {
	SongID          string `json:"songId"`
	VideoID         string `json:"videoId"`
	Title           string `json:"title"`
	Artist          string `json:"artist"`
	DurationSeconds int    `json:"durationSeconds"`
	ThumbnailURL    string `json:"thumbnailUrl"`
	Genre           string `json:"genre"`
	ListenedSeconds int    `json:"listenedSeconds"`
}

// Record logs a listening history entry for a Google/YouTube track.
func (h *HistoryHandler) Record(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	var req recordHistoryRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data riwayat tidak valid.")
		return
	}
	videoID := resolveTrackVideoID(req.VideoID, req.SongID)
	if videoID == "" || req.ListenedSeconds < 0 || req.ListenedSeconds > 86400 {
		httpx.Error(w, http.StatusBadRequest, "Data riwayat tidak valid.")
		return
	}

	id, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan riwayat.")
		return
	}
	title, artist, dur, thumb, genre := normaliseTrackMeta(videoID, req.Title, req.Artist, req.DurationSeconds, req.ThumbnailURL, req.Genre)

	if _, err := h.db.Exec(
		r.Context(),
		`INSERT INTO listening_history (id, user_id, video_id, title, artist, duration_seconds, thumbnail_url, genre, listened_seconds, listened_at)
		 VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, NOW())`,
		id, user.ID, videoID, title, artist, dur, thumb, genre, req.ListenedSeconds,
	); err != nil {
		log.Printf("HISTORY_RECORD_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan riwayat.")
		return
	}
	httpx.JSON(w, http.StatusCreated, map[string]bool{"saved": true})
}
