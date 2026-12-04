package handlers

import (
	"context"
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

// RecommendationHandler serves personalized song and public playlist recommendations.
type RecommendationHandler struct {
	db   *pgxpool.Pool
	auth *auth.Service
}

// NewRecommendationHandler constructs a RecommendationHandler.
func NewRecommendationHandler(db *pgxpool.Pool, authSvc *auth.Service) *RecommendationHandler {
	return &RecommendationHandler{db: db, auth: authSvc}
}

type recSongDTO struct {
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

type recPlaylistDTO struct {
	ID          string           `json:"id"`
	UserID      string           `json:"userId"`
	Name        string           `json:"name"`
	Description *string          `json:"description"`
	IsPublic    bool             `json:"isPublic"`
	OwnerName   string           `json:"ownerName"`
	CreatedAt   time.Time        `json:"createdAt"`
	UpdatedAt   time.Time        `json:"updatedAt"`
	Count       playlistCountDTO `json:"_count"`
}

// Get returns personalized song recommendations ("forYouSongs"), popular tracks ("trendingSongs"),
// and public playlists with published songs ("featuredPlaylists").
func (h *RecommendationHandler) Get(w http.ResponseWriter, r *http.Request) {
	user, _ := h.auth.ResolveUser(r)
	userID := ""
	if user != nil {
		userID = user.ID
	}

	forYou, err := h.queryForYouSongs(r.Context(), userID, 8)
	if err != nil {
		log.Printf("REC_FOR_YOU_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat rekomendasi lagu.")
		return
	}

	trending, err := h.queryTrendingSongs(r.Context(), userID, 8)
	if err != nil {
		log.Printf("REC_TRENDING_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat lagu populer.")
		return
	}

	playlists, err := h.queryFeaturedPlaylists(r.Context(), 6)
	if err != nil {
		log.Printf("REC_PLAYLISTS_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat rekomendasi playlist.")
		return
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"forYouSongs":       forYou,
		"trendingSongs":     trending,
		"featuredPlaylists": playlists,
	})
}

func (h *RecommendationHandler) queryForYouSongs(ctx context.Context, userID string, limit int) ([]recSongDTO, error) {
	if userID == "" {
		rows, err := h.db.Query(
			ctx,
			`SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds,
			        s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name, false
			 FROM songs s
			 JOIN genres g ON g.id = s.genre_id
			 WHERE s.status = 'PUBLISHED'
			 ORDER BY RANDOM()
			 LIMIT $1`,
			limit,
		)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		return scanRecSongs(rows)
	}

	// Rank songs matching user's favorite/listened genres first, then fill with fresh catalog tracks.
	rows, err := h.db.Query(
		ctx,
		`WITH genre_scores AS (
			SELECT s.genre_id, SUM(w.weight) AS score
			FROM (
				SELECT song_id, 1 AS weight FROM listening_history WHERE user_id = $1::uuid
				UNION ALL
				SELECT song_id, 2 AS weight FROM favorites WHERE user_id = $1::uuid
			) w
			JOIN songs s ON s.id = w.song_id
			GROUP BY s.genre_id
		)
		SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds,
		       s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name,
		       (f.song_id IS NOT NULL) AS is_favorite
		FROM songs s
		JOIN genres g ON g.id = s.genre_id
		LEFT JOIN genre_scores gs ON gs.genre_id = s.genre_id
		LEFT JOIN favorites f ON f.song_id = s.id AND f.user_id = $1::uuid
		WHERE s.status = 'PUBLISHED'
		ORDER BY COALESCE(gs.score, 0) DESC, RANDOM()
		LIMIT $2`,
		userID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRecSongs(rows)
}

func (h *RecommendationHandler) queryTrendingSongs(ctx context.Context, userID string, limit int) ([]recSongDTO, error) {
	if userID == "" {
		rows, err := h.db.Query(
			ctx,
			`SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds,
			        s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name, false
			 FROM songs s
			 JOIN genres g ON g.id = s.genre_id
			 LEFT JOIN listening_history lh ON lh.song_id = s.id
			 LEFT JOIN favorites f ON f.song_id = s.id
			 WHERE s.status = 'PUBLISHED'
			 GROUP BY s.id, g.name
			 ORDER BY (COUNT(DISTINCT lh.id) + COUNT(DISTINCT f.user_id) * 2) DESC, s.created_at DESC
			 LIMIT $1`,
			limit,
		)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		return scanRecSongs(rows)
	}

	rows, err := h.db.Query(
		ctx,
		`SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds,
		        s.source_type::text, s.youtube_video_id, s.thumbnail_url, g.name,
		        BOOL_OR(uf.song_id IS NOT NULL) AS is_favorite
		 FROM songs s
		 JOIN genres g ON g.id = s.genre_id
		 LEFT JOIN listening_history lh ON lh.song_id = s.id
		 LEFT JOIN favorites f ON f.song_id = s.id
		 LEFT JOIN favorites uf ON uf.song_id = s.id AND uf.user_id = $1::uuid
		 WHERE s.status = 'PUBLISHED'
		 GROUP BY s.id, g.name
		 ORDER BY (COUNT(DISTINCT lh.id) + COUNT(DISTINCT f.user_id) * 2) DESC, s.created_at DESC
		 LIMIT $2`,
		userID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanRecSongs(rows)
}

func (h *RecommendationHandler) queryFeaturedPlaylists(ctx context.Context, limit int) ([]recPlaylistDTO, error) {
	rows, err := h.db.Query(
		ctx,
		`SELECT p.id::text, p.user_id::text, p.name, p.description, p.is_public,
		        u.display_name, p.created_at, p.updated_at, COUNT(s.id)::int
		 FROM playlists p
		 JOIN users u ON u.id = p.user_id
		 JOIN playlist_songs ps ON ps.playlist_id = p.id
		 JOIN songs s ON s.id = ps.song_id AND s.status = 'PUBLISHED'
		 WHERE p.is_public = true
		 GROUP BY p.id, u.display_name
		 HAVING COUNT(s.id) > 0
		 ORDER BY COUNT(s.id) DESC, p.updated_at DESC
		 LIMIT $1`,
		limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	list := make([]recPlaylistDTO, 0)
	for rows.Next() {
		var item recPlaylistDTO
		if err := rows.Scan(
			&item.ID, &item.UserID, &item.Name, &item.Description, &item.IsPublic,
			&item.OwnerName, &item.CreatedAt, &item.UpdatedAt, &item.Count.Songs,
		); err != nil {
			return nil, err
		}
		list = append(list, item)
	}
	return list, rows.Err()
}

type songScanner interface {
	Next() bool
	Scan(dest ...any) error
	Err() error
}

func scanRecSongs(rows songScanner) ([]recSongDTO, error) {
	list := make([]recSongDTO, 0)
	for rows.Next() {
		var item recSongDTO
		if err := rows.Scan(
			&item.ID, &item.Title, &item.Artist, &item.Album, &item.DurationSeconds,
			&item.SourceType, &item.YouTubeVideoID, &item.ThumbnailURL, &item.Genre, &item.IsFavorite,
		); err != nil {
			return nil, err
		}
		list = append(list, item)
	}
	return list, rows.Err()
}
