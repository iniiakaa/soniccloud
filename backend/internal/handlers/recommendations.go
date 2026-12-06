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

// RecommendationHandler serves personalized song recommendations from Google YouTube Music
// alongside featured public playlists from SonicCloud.
type RecommendationHandler struct {
	db   *pgxpool.Pool
	auth *auth.Service
	yt   *YouTubeHandler
}

// NewRecommendationHandler constructs a RecommendationHandler.
func NewRecommendationHandler(db *pgxpool.Pool, authSvc *auth.Service, yt *YouTubeHandler) *RecommendationHandler {
	return &RecommendationHandler{db: db, auth: authSvc, yt: yt}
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

// Get returns personalized Google YouTube Music recommendations ("forYouSongs"),
// trending chart tracks ("trendingSongs"), and public user playlists ("featuredPlaylists").
func (h *RecommendationHandler) Get(w http.ResponseWriter, r *http.Request) {
	user, _ := h.auth.ResolveUser(r)
	userID := ""
	if user != nil {
		userID = user.ID
	}

	trending, err := h.yt.FetchGoogleChartSongs(r.Context(), 8)
	if err != nil {
		log.Printf("REC_TRENDING_ERROR: %v", err)
		trending = []GoogleSongDTO{}
	}

	forYou, err := h.queryForYouSongs(r.Context(), userID, trending)
	if err != nil {
		log.Printf("REC_FOR_YOU_ERROR: %v", err)
		forYou = []GoogleSongDTO{}
	}

	trending = h.yt.attachFavorites(r.Context(), r, trending)
	forYou = h.yt.attachFavorites(r.Context(), r, forYou)

	playlists, err := h.queryFeaturedPlaylists(r.Context(), 6)
	if err != nil {
		log.Printf("REC_PLAYLISTS_ERROR: %v", err)
		playlists = []recPlaylistDTO{}
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"forYouSongs":       forYou,
		"trendingSongs":     trending,
		"featuredPlaylists": playlists,
	})
}

func (h *RecommendationHandler) queryForYouSongs(ctx context.Context, userID string, charts []GoogleSongDTO) ([]GoogleSongDTO, error) {
	if userID != "" {
		var seedArtist, seedGenre, seedVideoID string
		err := h.db.QueryRow(
			ctx,
			`SELECT artist, genre, video_id FROM (
				SELECT artist, genre, video_id, created_at AS ts, 2 AS prio FROM favorites WHERE user_id = $1::uuid
				UNION ALL
				SELECT artist, genre, video_id, listened_at AS ts, 1 AS prio FROM listening_history WHERE user_id = $1::uuid
			) seeds
			ORDER BY prio DESC, ts DESC
			LIMIT 1`,
			userID,
		).Scan(&seedArtist, &seedGenre, &seedVideoID)
		if err == nil && seedVideoID != "" {
			if items, radioErr := h.yt.fetchYouTubeMusicRadio(ctx, seedVideoID, map[string]bool{seedVideoID: true}); radioErr == nil && len(items) > 0 {
				if len(items) > 8 {
					items = items[:8]
				}
				return toGoogleSongs(items, seedGenre), nil
			}
			if seedArtist != "" {
				if items, searchErr := h.yt.searchYouTubeMusic(ctx, seedArtist); searchErr == nil && len(items) > 0 {
					if len(items) > 8 {
						items = items[:8]
					}
					return toGoogleSongs(items, seedGenre), nil
				}
			}
		}
	}

	if items, err := h.yt.searchYouTubeMusic(ctx, "lagu pop hits indonesia"); err == nil && len(items) > 0 {
		if len(items) > 8 {
			items = items[:8]
		}
		return toGoogleSongs(items, "Pilihan Editor"), nil
	}
	return charts, nil
}

func (h *RecommendationHandler) queryFeaturedPlaylists(ctx context.Context, limit int) ([]recPlaylistDTO, error) {
	rows, err := h.db.Query(
		ctx,
		`SELECT p.id::text, p.user_id::text, p.name, p.description, p.is_public,
		        u.display_name, p.created_at, p.updated_at, COUNT(ps.video_id)::int
		 FROM playlists p
		 JOIN users u ON u.id = p.user_id
		 JOIN playlist_songs ps ON ps.playlist_id = p.id
		 WHERE p.is_public = true
		 GROUP BY p.id, u.display_name
		 HAVING COUNT(ps.video_id) > 0
		 ORDER BY COUNT(ps.video_id) DESC, p.updated_at DESC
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
