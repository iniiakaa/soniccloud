package handlers

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
	"soniccloud/backend/internal/storage"
)

const (
	maxAudioBytes     = 20 * 1024 * 1024
	maxCoverBytes     = 5 * 1024 * 1024
	maxUploadBody     = 26 * 1024 * 1024
	maxDurationSecond = 3600
)

// SongHandler serves song catalog, upload, ownership management, and media streaming.
type SongHandler struct {
	db      *pgxpool.Pool
	storage *storage.Client
	auth    *auth.Service
}

// NewSongHandler constructs a SongHandler.
func NewSongHandler(db *pgxpool.Pool, store *storage.Client, authSvc *auth.Service) *SongHandler {
	return &SongHandler{db: db, storage: store, auth: authSvc}
}

type publicSongDTO struct {
	ID              string     `json:"id"`
	Title           string     `json:"title"`
	Artist          string     `json:"artist"`
	Album           *string    `json:"album"`
	DurationSeconds int        `json:"durationSeconds"`
	Status          string     `json:"status"`
	SourceType      string     `json:"sourceType"`
	YouTubeVideoID  *string    `json:"youtubeVideoId,omitempty"`
	ThumbnailURL    *string    `json:"thumbnailUrl,omitempty"`
	Genre           string     `json:"genre"`
	GenreID         string     `json:"genreId"`
	OwnerName       string     `json:"ownerName"`
	CreatedAt       time.Time  `json:"createdAt"`
	PublishedAt     *time.Time `json:"publishedAt"`
}

// ListPublic returns published songs matching optional search query q and genreId.
func (h *SongHandler) ListPublic(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	genreID := strings.TrimSpace(r.URL.Query().Get("genreId"))
	limit := 60
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil && parsed > 0 && parsed <= 100 {
			limit = parsed
		}
	}

	if genreID != "" && !httpx.IsUUID(genreID) {
		httpx.JSON(w, http.StatusOK, []publicSongDTO{})
		return
	}

	args := []any{}
	clauses := []string{`s.status = 'PUBLISHED'`}
	addArg := func(v any) string {
		args = append(args, v)
		return fmt.Sprintf("$%d", len(args))
	}

	if genreID != "" {
		clauses = append(clauses, fmt.Sprintf(`s.genre_id = %s::uuid`, addArg(genreID)))
	}
	if q != "" {
		p := addArg("%" + q + "%")
		clauses = append(clauses, fmt.Sprintf(`(s.title ILIKE %s OR s.artist ILIKE %s OR COALESCE(s.album, '') ILIKE %s)`, p, p, p))
	}
	limitPlaceholder := addArg(limit)

	query := fmt.Sprintf(`
		SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds, s.status::text,
		       s.source_type::text, s.youtube_video_id, s.thumbnail_url,
		       g.name, s.genre_id::text, u.display_name, s.created_at, s.published_at
		FROM songs s
		JOIN genres g ON g.id = s.genre_id
		JOIN users u ON u.id = s.owner_id
		WHERE %s
		ORDER BY s.published_at DESC NULLS LAST, s.created_at DESC
		LIMIT %s`,
		strings.Join(clauses, " AND "),
		limitPlaceholder,
	)

	rows, err := h.db.Query(r.Context(), query, args...)
	if err != nil {
		log.Printf("SONGS_LIST_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat katalog lagu.")
		return
	}
	defer rows.Close()

	songs := make([]publicSongDTO, 0)
	for rows.Next() {
		var item publicSongDTO
		if err := rows.Scan(
			&item.ID, &item.Title, &item.Artist, &item.Album, &item.DurationSeconds,
			&item.Status, &item.SourceType, &item.YouTubeVideoID, &item.ThumbnailURL,
			&item.Genre, &item.GenreID, &item.OwnerName, &item.CreatedAt, &item.PublishedAt,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca katalog lagu.")
			return
		}
		songs = append(songs, item)
	}
	httpx.JSON(w, http.StatusOK, songs)
}

type mySongDTO struct {
	ID              string    `json:"id"`
	Title           string    `json:"title"`
	Artist          string    `json:"artist"`
	Album           *string   `json:"album"`
	DurationSeconds int       `json:"durationSeconds"`
	Status          string    `json:"status"`
	RejectionReason *string   `json:"rejectionReason"`
	GenreID         string    `json:"genreId"`
	Genre           string    `json:"genre"`
	CreatedAt       time.Time `json:"createdAt"`
}

// ListMine returns all songs uploaded by the authenticated user.
func (h *SongHandler) ListMine(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	rows, err := h.db.Query(
		r.Context(),
		`SELECT s.id::text, s.title, s.artist, s.album, s.duration_seconds, s.status::text,
		        s.rejection_reason, s.genre_id::text, g.name, s.created_at
		 FROM songs s
		 JOIN genres g ON g.id = s.genre_id
		 WHERE s.owner_id = $1::uuid
		 ORDER BY s.created_at DESC`,
		user.ID,
	)
	if err != nil {
		log.Printf("SONGS_MINE_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal memuat daftar lagu Anda.")
		return
	}
	defer rows.Close()

	songs := make([]mySongDTO, 0)
	for rows.Next() {
		var item mySongDTO
		if err := rows.Scan(
			&item.ID, &item.Title, &item.Artist, &item.Album, &item.DurationSeconds,
			&item.Status, &item.RejectionReason, &item.GenreID, &item.Genre, &item.CreatedAt,
		); err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Gagal membaca data lagu Anda.")
			return
		}
		songs = append(songs, item)
	}
	httpx.JSON(w, http.StatusOK, songs)
}

// Upload validates an MP3 + optional cover, stores them in S3, and creates a PENDING song record.
func (h *SongHandler) Upload(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBody)

	if err := r.ParseMultipartForm(maxUploadBody); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Payload unggahan terlalu besar atau tidak valid.")
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	title := strings.TrimSpace(r.FormValue("title"))
	artist := strings.TrimSpace(r.FormValue("artist"))
	album := strings.TrimSpace(r.FormValue("album"))
	genreID := strings.TrimSpace(r.FormValue("genreId"))
	durationSeconds, err := strconv.Atoi(strings.TrimSpace(r.FormValue("durationSeconds")))

	titleLen := utf8.RuneCountInString(title)
	artistLen := utf8.RuneCountInString(artist)
	if titleLen < 1 || titleLen > 200 || artistLen < 1 || artistLen > 150 || utf8.RuneCountInString(album) > 150 {
		httpx.Error(w, http.StatusBadRequest, "Judul atau nama artis tidak valid.")
		return
	}
	if err != nil || durationSeconds <= 0 || durationSeconds > maxDurationSecond {
		httpx.Error(w, http.StatusBadRequest, "Durasi lagu tidak valid.")
		return
	}
	if !httpx.IsUUID(genreID) {
		httpx.Error(w, http.StatusBadRequest, "Genre tidak ditemukan.")
		return
	}

	audioFile, audioHeader, err := r.FormFile("audio")
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "File MP3 wajib dipilih.")
		return
	}
	defer audioFile.Close()

	audioBytes, err := readLimitedFile(audioFile, maxAudioBytes)
	if err != nil {
		httpx.Error(w, http.StatusBadRequest, "Ukuran MP3 maksimal 20 MB.")
		return
	}
	if len(audioBytes) == 0 {
		httpx.Error(w, http.StatusBadRequest, "File MP3 wajib dipilih.")
		return
	}

	audioMime := strings.ToLower(strings.TrimSpace(audioHeader.Header.Get("Content-Type")))
	if !strings.HasSuffix(strings.ToLower(audioHeader.Filename), ".mp3") || (audioMime != "audio/mpeg" && audioMime != "audio/mp3") {
		httpx.Error(w, http.StatusBadRequest, "Format audio harus MP3 (audio/mpeg).")
		return
	}
	if !hasValidMP3Header(audioBytes) {
		httpx.Error(w, http.StatusBadRequest, "Isi file tidak terdeteksi sebagai MP3 yang valid.")
		return
	}

	var genreExists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM genres WHERE id = $1::uuid)`, genreID).Scan(&genreExists); err != nil || !genreExists {
		httpx.Error(w, http.StatusBadRequest, "Genre tidak ditemukan.")
		return
	}

	var coverBytes []byte
	var coverMime, coverExt string
	coverFile, coverHeader, coverErr := r.FormFile("cover")
	if coverErr == nil {
		defer coverFile.Close()
		if coverHeader.Size > 0 {
			coverBytes, err = readLimitedFile(coverFile, maxCoverBytes)
			if err != nil {
				httpx.Error(w, http.StatusBadRequest, "Ukuran cover maksimal 5 MB.")
				return
			}
			coverMime = strings.ToLower(strings.TrimSpace(coverHeader.Header.Get("Content-Type")))
			if coverMime == "" || coverMime == "application/octet-stream" {
				coverMime = http.DetectContentType(coverBytes)
			}
			switch coverMime {
			case "image/jpeg":
				coverExt = "jpg"
			case "image/png":
				coverExt = "png"
			case "image/webp":
				coverExt = "webp"
			default:
				httpx.Error(w, http.StatusBadRequest, "Cover harus JPG, PNG, atau WEBP.")
				return
			}
		}
	}

	songID, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Upload gagal.")
		return
	}

	audioKey := fmt.Sprintf("pending/%s/%s.mp3", user.ID, songID)
	if err := h.storage.Upload(r.Context(), audioKey, audioBytes, "audio/mpeg"); err != nil {
		log.Printf("UPLOAD_AUDIO_S3_ERROR: %v", err)
		status := http.StatusInternalServerError
		msg := "Upload gagal."
		if errors.Is(err, storage.ErrNotConfigured) {
			status = http.StatusServiceUnavailable
			msg = "Storage bucket belum dikonfigurasi."
		}
		httpx.Error(w, status, msg)
		return
	}

	var coverKey *string
	if len(coverBytes) > 0 {
		key := fmt.Sprintf("covers/%s/%s.%s", user.ID, songID, coverExt)
		if err := h.storage.Upload(r.Context(), key, coverBytes, coverMime); err != nil {
			_ = h.storage.Delete(context.Background(), audioKey)
			log.Printf("UPLOAD_COVER_S3_ERROR: %v", err)
			httpx.Error(w, http.StatusInternalServerError, "Upload cover gagal.")
			return
		}
		coverKey = &key
	}

	var albumPtr *string
	if album != "" {
		albumPtr = &album
	}

	_, err = h.db.Exec(
		r.Context(),
		`INSERT INTO songs (
			id, owner_id, genre_id, title, artist, album, duration_seconds,
			audio_object_key, cover_object_key, audio_mime_type, audio_size_bytes,
			status, created_at, updated_at
		) VALUES (
			$1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7,
			$8, $9, 'audio/mpeg', $10,
			'PENDING', NOW(), NOW()
		)`,
		songID, user.ID, genreID, title, artist, albumPtr, durationSeconds,
		audioKey, coverKey, int64(len(audioBytes)),
	)
	if err != nil {
		_ = h.storage.Delete(context.Background(), audioKey)
		if coverKey != nil {
			_ = h.storage.Delete(context.Background(), *coverKey)
		}
		log.Printf("UPLOAD_DB_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Upload gagal.")
		return
	}

	httpx.JSON(w, http.StatusCreated, map[string]any{
		"song": map[string]string{
			"id":     songID,
			"title":  title,
			"status": "PENDING",
		},
		"message": "Lagu berhasil diunggah dan menunggu moderasi.",
	})
}

type updateSongRequest struct {
	Title   string `json:"title"`
	Artist  string `json:"artist"`
	Album   string `json:"album"`
	GenreID string `json:"genreId"`
}

// UpdateMine updates metadata for an owner's PENDING or REJECTED song and resubmits it.
func (h *SongHandler) UpdateMine(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	var req updateSongRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data lagu tidak valid.")
		return
	}

	req.Title = strings.TrimSpace(req.Title)
	req.Artist = strings.TrimSpace(req.Artist)
	req.Album = strings.TrimSpace(req.Album)
	req.GenreID = strings.TrimSpace(req.GenreID)

	if utf8.RuneCountInString(req.Title) < 1 || utf8.RuneCountInString(req.Title) > 200 ||
		utf8.RuneCountInString(req.Artist) < 1 || utf8.RuneCountInString(req.Artist) > 150 ||
		utf8.RuneCountInString(req.Album) > 150 || !httpx.IsUUID(req.GenreID) {
		httpx.Error(w, http.StatusBadRequest, "Data lagu tidak valid.")
		return
	}

	var status string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT status::text FROM songs WHERE id = $1::uuid AND owner_id = $2::uuid`,
		id, user.ID,
	).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memeriksa data lagu.")
		return
	}
	if status != "PENDING" && status != "REJECTED" {
		httpx.Error(w, http.StatusConflict, "Lagu yang sudah dipublikasikan tidak dapat diedit pada versi pertama.")
		return
	}

	var genreExists bool
	if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM genres WHERE id = $1::uuid)`, req.GenreID).Scan(&genreExists); err != nil || !genreExists {
		httpx.Error(w, http.StatusBadRequest, "Genre tidak ditemukan.")
		return
	}

	var albumPtr *string
	if req.Album != "" {
		albumPtr = &req.Album
	}

	_, err = h.db.Exec(
		r.Context(),
		`UPDATE songs
		 SET title = $1, artist = $2, album = $3, genre_id = $4::uuid,
		     status = 'PENDING', rejection_reason = NULL, moderated_by = NULL,
		     moderated_at = NULL, published_at = NULL, updated_at = NOW()
		 WHERE id = $5::uuid AND owner_id = $6::uuid`,
		req.Title, req.Artist, albumPtr, req.GenreID, id, user.ID,
	)
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal memperbarui lagu.")
		return
	}

	httpx.JSON(w, http.StatusOK, map[string]any{
		"updated": true,
		"message": "Metadata diperbarui dan dikirim ulang untuk moderasi.",
	})
}

// DeleteMine archives an owner's song and deletes its S3 objects.
func (h *SongHandler) DeleteMine(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	var audioKey, coverKey *string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT audio_object_key, cover_object_key FROM songs WHERE id = $1::uuid AND owner_id = $2::uuid`,
		id, user.ID,
	).Scan(&audioKey, &coverKey)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menghapus lagu.")
		return
	}

	if _, err := h.db.Exec(
		r.Context(),
		`UPDATE songs SET status = 'ARCHIVED', updated_at = NOW() WHERE id = $1::uuid`,
		id,
	); err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal mengarsipkan lagu.")
		return
	}

	if h.storage != nil {
		if audioKey != nil && *audioKey != "" {
			_ = h.storage.Delete(context.Background(), *audioKey)
		}
		if coverKey != nil && *coverKey != "" {
			_ = h.storage.Delete(context.Background(), *coverKey)
		}
	}

	httpx.JSON(w, http.StatusOK, map[string]bool{"archived": true})
}

// Stream redirects to a presigned S3 GET URL for playback.
func (h *SongHandler) Stream(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}

	var ownerID, status, sourceType string
	var audioKey *string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT owner_id::text, status::text, source_type::text, audio_object_key FROM songs WHERE id = $1::uuid`,
		id,
	).Scan(&ownerID, &status, &sourceType, &audioKey)
	if errors.Is(err, pgx.ErrNoRows) {
		httpx.Error(w, http.StatusNotFound, "Lagu tidak ditemukan.")
		return
	}
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Audio tidak dapat dimuat.")
		return
	}

	if status != "PUBLISHED" {
		u, ok := h.auth.ResolveUser(r)
		if !ok || (u.ID != ownerID && u.Role != "ADMIN") {
			httpx.Error(w, http.StatusNotFound, "Lagu belum tersedia.")
			return
		}
	}

	if sourceType == "YOUTUBE" || audioKey == nil || *audioKey == "" {
		httpx.Error(w, http.StatusBadRequest, "Lagu YouTube diputar melalui YouTube Player.")
		return
	}

	signedURL, err := h.storage.CreateReadURL(r.Context(), *audioKey, time.Hour)
	if err != nil {
		log.Printf("STREAM_URL_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Audio tidak dapat dimuat.")
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, signedURL, http.StatusTemporaryRedirect)
}

// Cover redirects to a presigned S3 GET URL or external thumbnail URL for the song's cover image.
func (h *SongHandler) Cover(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !httpx.IsUUID(id) {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	var ownerID, status string
	var coverKey, thumbURL *string
	err := h.db.QueryRow(
		r.Context(),
		`SELECT owner_id::text, status::text, cover_object_key, thumbnail_url FROM songs WHERE id = $1::uuid`,
		id,
	).Scan(&ownerID, &status, &coverKey, &thumbURL)
	if err != nil || ((coverKey == nil || *coverKey == "") && (thumbURL == nil || *thumbURL == "")) {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	if status != "PUBLISHED" {
		u, ok := h.auth.ResolveUser(r)
		if !ok || (u.ID != ownerID && u.Role != "ADMIN") {
			w.WriteHeader(http.StatusNotFound)
			return
		}
	}

	if coverKey == nil || *coverKey == "" {
		w.Header().Set("Cache-Control", "public, max-age=3600")
		http.Redirect(w, r, *thumbURL, http.StatusTemporaryRedirect)
		return
	}

	signedURL, err := h.storage.CreateReadURL(r.Context(), *coverKey, time.Hour)
	if err != nil {
		log.Printf("COVER_URL_ERROR: %v", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}

	w.Header().Set("Cache-Control", "private, max-age=300")
	http.Redirect(w, r, signedURL, http.StatusTemporaryRedirect)
}

func readLimitedFile(file multipart.File, maxBytes int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, errors.New("file too large")
	}
	return data, nil
}

func hasValidMP3Header(buf []byte) bool {
	if len(buf) < 3 {
		return false
	}
	if string(buf[:3]) == "ID3" {
		return true
	}
	return buf[0] == 0xff && (buf[1]&0xe0) == 0xe0
}
