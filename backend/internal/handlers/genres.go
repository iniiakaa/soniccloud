package handlers

import (
	"log"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/httpx"
)

// GenreHandler serves genre listing endpoints.
type GenreHandler struct {
	db *pgxpool.Pool
}

// NewGenreHandler constructs a GenreHandler.
func NewGenreHandler(db *pgxpool.Pool) *GenreHandler {
	return &GenreHandler{db: db}
}

type genreDTO struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Description *string   `json:"description"`
	CreatedAt   time.Time `json:"createdAt"`
}

// List returns all music genres sorted alphabetically.
func (h *GenreHandler) List(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.Query(
		r.Context(),
		`SELECT id::text, name, description, created_at FROM genres ORDER BY name ASC`,
	)
	if err != nil {
		log.Printf("GENRES_LIST_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat daftar genre.")
		return
	}
	defer rows.Close()

	genres := make([]genreDTO, 0)
	for rows.Next() {
		var g genreDTO
		if err := rows.Scan(&g.ID, &g.Name, &g.Description, &g.CreatedAt); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca data genre.")
			return
		}
		genres = append(genres, g)
	}
	httpx.JSON(w, http.StatusOK, genres)
}
