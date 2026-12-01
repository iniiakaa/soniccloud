package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os/signal"
	"syscall"
	"time"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/db"
	"soniccloud/backend/internal/handlers"
	"soniccloud/backend/internal/httpx"
	"soniccloud/backend/internal/hub"
	"soniccloud/backend/internal/party"
	"soniccloud/backend/internal/storage"
)

func main() {
	cfg := config.Load()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database init failed: %v", err)
	}
	defer pool.Close()

	store, err := storage.New(ctx, cfg)
	if err != nil {
		log.Fatalf("storage init failed: %v", err)
	}
	if store == nil {
		log.Printf("WARNING: S3 storage is not configured; upload/stream endpoints will return an error until S3_* env vars are set")
	}

	authSvc := auth.NewService(cfg, pool)
	authHandler := handlers.NewAuthHandler(cfg, pool)
	genreHandler := handlers.NewGenreHandler(pool)
	songHandler := handlers.NewSongHandler(pool, store, authSvc)
	youtubeHandler := handlers.NewYouTubeHandler(pool)
	lyricsHandler := handlers.NewLyricsHandler()
	playlistHandler := handlers.NewPlaylistHandler(pool)
	favoriteHandler := handlers.NewFavoriteHandler(pool)
	historyHandler := handlers.NewHistoryHandler(pool)
	adminHandler := handlers.NewAdminHandler(pool, store)

	partyStore := party.NewPartyStore(cfg)
	partyHub := hub.NewHub()
	partyHandler := handlers.NewPartyHandler(cfg, pool, partyStore, partyHub)
	go handlers.StartHeartbeatLoop(ctx, cfg, partyStore, partyHub)

	mux := http.NewServeMux()

	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		pingCtx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := pool.Ping(pingCtx); err != nil {
			httpx.Error(w, http.StatusServiceUnavailable, "database unavailable")
			return
		}
		httpx.JSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"service": "soniccloud-go-backend",
			"parties": partyStore.Count(),
		})
	})

	// Listen Together / Party Sync
	mux.HandleFunc("GET /api/time", partyHandler.Time)
	mux.HandleFunc("POST /api/parties", authSvc.RequireUser(partyHandler.Create))
	mux.HandleFunc("POST /api/parties/{code}/join", authSvc.RequireUser(partyHandler.Join))
	mux.HandleFunc("GET /api/parties/{code}", partyHandler.Get)
	mux.HandleFunc("GET /api/parties/{code}/preview", partyHandler.Preview)
	mux.HandleFunc("POST /api/parties/{code}/leave", partyHandler.Leave)
	mux.HandleFunc("GET /invite/{code}", partyHandler.Invite)
	mux.HandleFunc("GET /ws/parties/{code}", partyHandler.WebSocket)

	// Auth & Profile
	mux.HandleFunc("POST /api/auth/register", authHandler.Register)
	mux.HandleFunc("POST /api/register", authHandler.Register)
	mux.HandleFunc("POST /api/auth/login", authHandler.Login)
	mux.HandleFunc("POST /api/auth/logout", authHandler.Logout)
	mux.HandleFunc("GET /api/auth/me", authSvc.RequireUser(authHandler.Me))
	mux.HandleFunc("GET /api/profile", authSvc.RequireUser(authHandler.Profile))
	mux.HandleFunc("PATCH /api/profile", authSvc.RequireUser(authHandler.UpdateProfile))

	// Genres, Songs, YouTube & Lyrics
	mux.HandleFunc("GET /api/genres", genreHandler.List)
	mux.HandleFunc("GET /api/youtube/search", youtubeHandler.Search)
	mux.HandleFunc("GET /api/lyrics", lyricsHandler.Get)
	mux.HandleFunc("POST /api/songs/youtube", authSvc.RequireUser(youtubeHandler.ImportTrack))
	mux.HandleFunc("GET /api/songs", songHandler.ListPublic)
	mux.HandleFunc("GET /api/songs/mine", authSvc.RequireUser(songHandler.ListMine))
	mux.HandleFunc("POST /api/songs", authSvc.RequireUser(songHandler.Upload))
	mux.HandleFunc("PATCH /api/songs/{id}", authSvc.RequireUser(songHandler.UpdateMine))
	mux.HandleFunc("DELETE /api/songs/{id}", authSvc.RequireUser(songHandler.DeleteMine))
	mux.HandleFunc("GET /api/songs/{id}/stream", songHandler.Stream)
	mux.HandleFunc("GET /api/songs/{id}/cover", songHandler.Cover)

	// Playlists
	mux.HandleFunc("GET /api/playlists", authSvc.RequireUser(playlistHandler.List))
	mux.HandleFunc("POST /api/playlists", authSvc.RequireUser(playlistHandler.Create))
	mux.HandleFunc("GET /api/playlists/{id}", authSvc.RequireUser(playlistHandler.Get))
	mux.HandleFunc("PATCH /api/playlists/{id}", authSvc.RequireUser(playlistHandler.Update))
	mux.HandleFunc("DELETE /api/playlists/{id}", authSvc.RequireUser(playlistHandler.Delete))
	mux.HandleFunc("POST /api/playlists/{id}/songs", authSvc.RequireUser(playlistHandler.AddSong))
	mux.HandleFunc("DELETE /api/playlists/{id}/songs", authSvc.RequireUser(playlistHandler.RemoveSong))

	// Favorites & History
	mux.HandleFunc("GET /api/favorites", authSvc.RequireUser(favoriteHandler.List))
	mux.HandleFunc("POST /api/favorites/{songId}", authSvc.RequireUser(favoriteHandler.Add))
	mux.HandleFunc("DELETE /api/favorites/{songId}", authSvc.RequireUser(favoriteHandler.Remove))
	mux.HandleFunc("GET /api/history", authSvc.RequireUser(historyHandler.List))
	mux.HandleFunc("POST /api/history", authSvc.RequireUser(historyHandler.Record))

	// Admin
	mux.HandleFunc("GET /api/admin/overview", authSvc.RequireAdmin(adminHandler.Overview))
	mux.HandleFunc("PATCH /api/admin/songs/{id}", authSvc.RequireAdmin(adminHandler.ModerateSong))
	mux.HandleFunc("GET /api/admin/genres", authSvc.RequireAdmin(adminHandler.ListGenres))
	mux.HandleFunc("POST /api/admin/genres", authSvc.RequireAdmin(adminHandler.CreateGenre))
	mux.HandleFunc("DELETE /api/admin/genres/{id}", authSvc.RequireAdmin(adminHandler.DeleteGenre))
	mux.HandleFunc("GET /api/admin/users", authSvc.RequireAdmin(adminHandler.ListUsers))
	mux.HandleFunc("POST /api/admin/users", authSvc.RequireAdmin(adminHandler.CreateUser))
	mux.HandleFunc("PATCH /api/admin/users/{id}", authSvc.RequireAdmin(adminHandler.UpdateUser))
	mux.HandleFunc("DELETE /api/admin/users/{id}", authSvc.RequireAdmin(adminHandler.DeleteUser))

	server := &http.Server{
		Addr:              fmt.Sprintf("0.0.0.0:%d", cfg.Port),
		Handler:           corsMiddleware(cfg, mux),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       60 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdownCtx)
	}()

	log.Printf("SonicCloud Go backend listening on http://localhost:%d", cfg.Port)
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server failed: %v", err)
	}
}

func corsMiddleware(cfg config.Config, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && cfg.IsAllowedOrigin(origin) {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		}
		if r.Method == http.MethodOptions {
			if origin != "" && !cfg.IsAllowedOrigin(origin) {
				http.Error(w, "origin not allowed", http.StatusForbidden)
				return
			}
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
