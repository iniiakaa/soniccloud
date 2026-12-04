package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/auth"
	"soniccloud/backend/internal/httpx"
)

var ytVideoIDRegex = regexp.MustCompile(`^[A-Za-z0-9_-]{11}$`)

// YouTubeHandler resolves YouTube search queries, URLs, and imports tracks into SonicCloud.
type YouTubeHandler struct {
	db   *pgxpool.Pool
	http *http.Client
}

// NewYouTubeHandler constructs a YouTubeHandler.
func NewYouTubeHandler(db *pgxpool.Pool) *YouTubeHandler {
	return &YouTubeHandler{
		db: db,
		http: &http.Client{
			Timeout: 10 * time.Second,
		},
	}
}

// YouTubeTrackDTO represents a playable YouTube search/oEmbed result.
type YouTubeTrackDTO struct {
	VideoID         string `json:"videoId"`
	Title           string `json:"title"`
	Artist          string `json:"artist"`
	DurationSeconds int    `json:"durationSeconds"`
	ThumbnailURL    string `json:"thumbnailUrl"`
}

// ExtractYouTubeVideoID parses a YouTube/YT Music URL or bare 11-character video ID.
func ExtractYouTubeVideoID(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if ytVideoIDRegex.MatchString(trimmed) {
		return trimmed
	}

	u, err := url.Parse(trimmed)
	if err != nil || u.Host == "" {
		return ""
	}
	host := strings.ToLower(strings.TrimPrefix(u.Host, "www."))
	host = strings.TrimPrefix(host, "m.")
	host = strings.TrimPrefix(host, "music.")

	if host == "youtu.be" {
		seg := strings.Trim(strings.Split(u.Path, "/")[1], "/")
		if len(strings.Split(u.Path, "/")) > 1 && ytVideoIDRegex.MatchString(seg) {
			return seg
		}
		return ""
	}

	if host != "youtube.com" {
		return ""
	}

	if v := u.Query().Get("v"); ytVideoIDRegex.MatchString(v) {
		return v
	}

	parts := strings.Split(strings.Trim(u.Path, "/"), "/")
	if len(parts) >= 2 && (parts[0] == "embed" || parts[0] == "shorts" || parts[0] == "live") {
		if ytVideoIDRegex.MatchString(parts[1]) {
			return parts[1]
		}
	}
	return ""
}

// Search handles GET /api/youtube/search?q=...&mode=music|all using YouTube Music (default) or general YouTube search.
func (h *YouTubeHandler) Search(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		httpx.Error(w, http.StatusBadRequest, "Kata kunci pencarian atau link YouTube wajib diisi.")
		return
	}

	if vid := ExtractYouTubeVideoID(q); vid != "" {
		track, err := h.fetchOEmbed(r.Context(), vid)
		if err != nil {
			httpx.Error(w, http.StatusBadGateway, "Gagal mengambil info video YouTube.")
			return
		}
		httpx.JSON(w, http.StatusOK, []YouTubeTrackDTO{track})
		return
	}

	mode := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("mode")))
	if mode == "all" {
		results, err := h.searchInnerTube(r.Context(), q)
		if err != nil {
			log.Printf("YOUTUBE_SEARCH_ERROR: %v", err)
			httpx.Error(w, http.StatusBadGateway, "Pencarian YouTube sedang tidak tersedia. Coba tempel link YouTube langsung.")
			return
		}
		httpx.JSON(w, http.StatusOK, results)
		return
	}

	results, err := h.searchYouTubeMusic(r.Context(), q)
	if err != nil {
		log.Printf("YTMUSIC_SEARCH_ERROR: %v", err)
		httpx.Error(w, http.StatusBadGateway, "Pencarian YouTube Music sedang tidak tersedia. Coba tempel link YouTube langsung.")
		return
	}
	httpx.JSON(w, http.StatusOK, results)
}

type importYouTubeRequest struct {
	VideoID         string `json:"videoId"`
	Title           string `json:"title"`
	Artist          string `json:"artist"`
	DurationSeconds int    `json:"durationSeconds"`
	ThumbnailURL    string `json:"thumbnailUrl"`
	GenreID         string `json:"genreId"`
}

// ImportTrack upserts a YouTube video as a PUBLISHED song in PostgreSQL so it can
// be favorited, added to playlists, and logged in listening history.
func (h *YouTubeHandler) ImportTrack(w http.ResponseWriter, r *http.Request) {
	user := auth.CurrentUser(r.Context())

	var req importYouTubeRequest
	if err := httpx.DecodeJSON(w, r, &req, 16*1024); err != nil {
		httpx.Error(w, http.StatusBadRequest, "Data lagu YouTube tidak valid.")
		return
	}

	videoID := ExtractYouTubeVideoID(req.VideoID)
	if videoID == "" {
		httpx.Error(w, http.StatusBadRequest, "Video ID atau URL YouTube tidak valid.")
		return
	}

	title := strings.TrimSpace(req.Title)
	artist := strings.TrimSpace(req.Artist)
	thumb := strings.TrimSpace(req.ThumbnailURL)

	if title == "" || artist == "" {
		if meta, err := h.fetchOEmbed(r.Context(), videoID); err == nil {
			if title == "" {
				title = meta.Title
			}
			if artist == "" {
				artist = meta.Artist
			}
			if thumb == "" {
				thumb = meta.ThumbnailURL
			}
		}
	}

	if title == "" {
		title = "YouTube Track " + videoID
	}
	if artist == "" {
		artist = "YouTube"
	}
	if thumb == "" {
		thumb = fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", videoID)
	}
	title = truncateRunes(title, 200)
	artist = truncateRunes(artist, 150)

	dur := req.DurationSeconds
	if dur <= 0 || dur > 86400 {
		dur = 180
	}

	genreID := strings.TrimSpace(req.GenreID)
	if httpx.IsUUID(genreID) {
		var exists bool
		if err := h.db.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM genres WHERE id = $1::uuid)`, genreID).Scan(&exists); err != nil || !exists {
			genreID = ""
		}
	} else {
		genreID = ""
	}
	if genreID == "" {
		err := h.db.QueryRow(
			r.Context(),
			`SELECT id::text FROM genres ORDER BY CASE WHEN name = 'Pop' THEN 0 ELSE 1 END, name ASC LIMIT 1`,
		).Scan(&genreID)
		if err != nil {
			httpx.Error(w, http.StatusInternalServerError, "Genre default belum tersedia.")
			return
		}
	}

	newID, err := httpx.NewUUID()
	if err != nil {
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan lagu YouTube.")
		return
	}

	var id, outTitle, outArtist, outGenre, outSource, outVideoID, outThumb string
	var outDuration int
	err = h.db.QueryRow(
		r.Context(),
		`INSERT INTO songs (
			id, owner_id, genre_id, title, artist, duration_seconds,
			source_type, youtube_video_id, thumbnail_url,
			status, published_at, created_at, updated_at
		) VALUES (
			$1::uuid, $2::uuid, $3::uuid, $4, $5, $6,
			'YOUTUBE', $7, $8,
			'PUBLISHED', NOW(), NOW(), NOW()
		)
		ON CONFLICT (youtube_video_id) DO UPDATE
		SET updated_at = NOW(),
		    status = 'PUBLISHED',
		    thumbnail_url = COALESCE(songs.thumbnail_url, EXCLUDED.thumbnail_url)
		RETURNING id::text, title, artist, duration_seconds, source_type::text, youtube_video_id, COALESCE(thumbnail_url, '')`,
		newID, user.ID, genreID, title, artist, dur, videoID, thumb,
	).Scan(&id, &outTitle, &outArtist, &outDuration, &outSource, &outVideoID, &outThumb)
	if err != nil {
		log.Printf("YOUTUBE_IMPORT_ERROR: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "Gagal menyimpan lagu YouTube.")
		return
	}

	_ = h.db.QueryRow(r.Context(), `SELECT g.name FROM songs s JOIN genres g ON g.id = s.genre_id WHERE s.id = $1::uuid`, id).Scan(&outGenre)

	httpx.JSON(w, http.StatusOK, map[string]any{
		"song": map[string]any{
			"id":              id,
			"title":           outTitle,
			"artist":          outArtist,
			"durationSeconds": outDuration,
			"sourceType":      outSource,
			"youtubeVideoId":  outVideoID,
			"thumbnailUrl":    outThumb,
			"genre":           outGenre,
		},
	})
}

func (h *YouTubeHandler) fetchOEmbed(ctx context.Context, videoID string) (YouTubeTrackDTO, error) {
	endpoint := "https://www.youtube.com/oembed?url=" + url.QueryEscape("https://www.youtube.com/watch?v="+videoID) + "&format=json"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return YouTubeTrackDTO{}, err
	}
	resp, err := h.http.Do(req)
	if err != nil {
		return YouTubeTrackDTO{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return YouTubeTrackDTO{}, fmt.Errorf("oembed status %d", resp.StatusCode)
	}

	var data struct {
		Title        string `json:"title"`
		AuthorName   string `json:"author_name"`
		ThumbnailURL string `json:"thumbnail_url"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&data); err != nil {
		return YouTubeTrackDTO{}, err
	}
	thumb := data.ThumbnailURL
	if thumb == "" {
		thumb = fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", videoID)
	}
	return YouTubeTrackDTO{
		VideoID:      videoID,
		Title:        strings.TrimSpace(data.Title),
		Artist:       strings.TrimSpace(data.AuthorName),
		ThumbnailURL: thumb,
	}, nil
}

func (h *YouTubeHandler) searchYouTubeMusic(ctx context.Context, query string) ([]YouTubeTrackDTO, error) {
	payload := map[string]any{
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB_REMIX",
				"clientVersion": "1.20241127.01.00",
				"hl":            "en",
				"gl":            "ID",
			},
		},
		"query":  query,
		"params": "EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D", // YouTube Music: Songs only
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://music.youtube.com/youtubei/v1/search?prettyPrint=false", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://music.youtube.com")
	req.Header.Set("Referer", "https://music.youtube.com/")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

	resp, err := h.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ytmusic search status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}

	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	items := ExtractMusicResultsFromInnerTube(parsed, 15)
	if len(items) == 0 {
		return nil, errors.New("no musicResponsiveListItemRenderer results found")
	}
	return items, nil
}

// ExtractMusicResultsFromInnerTube walks a YouTube Music search JSON tree and extracts song items.
func ExtractMusicResultsFromInnerTube(root any, limit int) []YouTubeTrackDTO {
	seen := make(map[string]bool)
	out := make([]YouTubeTrackDTO, 0, limit)

	var walk func(node any)
	walk = func(node any) {
		if len(out) >= limit {
			return
		}
		switch v := node.(type) {
		case []any:
			for _, item := range v {
				walk(item)
				if len(out) >= limit {
					return
				}
			}
		case map[string]any:
			if mr, ok := v["musicResponsiveListItemRenderer"].(map[string]any); ok {
				if dto, ok := parseMusicListItem(mr); ok && !seen[dto.VideoID] {
					seen[dto.VideoID] = true
					out = append(out, dto)
					return
				}
			}
			for _, child := range v {
				walk(child)
				if len(out) >= limit {
					return
				}
			}
		}
	}
	walk(root)
	return out
}

func parseMusicListItem(mr map[string]any) (YouTubeTrackDTO, bool) {
	vid := findNestedVideoID(mr["overlay"])
	if !ytVideoIDRegex.MatchString(vid) {
		vid = findNestedVideoID(mr["flexColumns"])
	}
	if !ytVideoIDRegex.MatchString(vid) {
		return YouTubeTrackDTO{}, false
	}

	cols, _ := mr["flexColumns"].([]any)
	if len(cols) == 0 {
		return YouTubeTrackDTO{}, false
	}

	title := extractFlexColumnRunsText(cols[0])
	if title == "" {
		return YouTubeTrackDTO{}, false
	}

	artist := ""
	durSec := 0
	if len(cols) > 1 {
		tokens := extractFlexColumnTokens(cols[1])
		for _, tok := range tokens {
			if tok == "•" || strings.EqualFold(tok, "Song") || strings.EqualFold(tok, "Video") {
				continue
			}
			if parsedDur := parseDurationClock(tok); parsedDur > 0 {
				durSec = parsedDur
				continue
			}
			if artist == "" {
				artist = tok
			}
		}
	}
	if artist == "" {
		artist = "YouTube Music"
	}

	thumb := fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", vid)
	if th, ok := mr["thumbnail"].(map[string]any); ok {
		if mtr, ok := th["musicThumbnailRenderer"].(map[string]any); ok {
			if inner, ok := mtr["thumbnail"].(map[string]any); ok {
				if arr, ok := inner["thumbnails"].([]any); ok && len(arr) > 0 {
					if last, ok := arr[len(arr)-1].(map[string]any); ok {
						if u, ok := last["url"].(string); ok && strings.HasPrefix(u, "http") {
							thumb = strings.Replace(u, "=w120-h120-", "=w544-h544-", 1)
						}
					}
				}
			}
		}
	}

	return YouTubeTrackDTO{
		VideoID:         vid,
		Title:           title,
		Artist:          artist,
		DurationSeconds: durSec,
		ThumbnailURL:    thumb,
	}, true
}

func findNestedVideoID(node any) string {
	switch v := node.(type) {
	case []any:
		for _, item := range v {
			if vid := findNestedVideoID(item); vid != "" {
				return vid
			}
		}
	case map[string]any:
		if vid, ok := v["videoId"].(string); ok && ytVideoIDRegex.MatchString(vid) {
			return vid
		}
		for _, child := range v {
			if vid := findNestedVideoID(child); vid != "" {
				return vid
			}
		}
	}
	return ""
}

func extractFlexColumnRunsText(col any) string {
	tokens := extractFlexColumnTokens(col)
	if len(tokens) == 0 {
		return ""
	}
	return strings.Join(tokens, "")
}

func extractFlexColumnTokens(col any) []string {
	cm, ok := col.(map[string]any)
	if !ok {
		return nil
	}
	renderer, ok := cm["musicResponsiveListItemFlexColumnRenderer"].(map[string]any)
	if !ok {
		return nil
	}
	textObj, ok := renderer["text"].(map[string]any)
	if !ok {
		return nil
	}
	runs, ok := textObj["runs"].([]any)
	if !ok {
		return nil
	}
	var tokens []string
	for _, r := range runs {
		if rm, ok := r.(map[string]any); ok {
			if txt, ok := rm["text"].(string); ok {
				trimmed := strings.TrimSpace(txt)
				if trimmed != "" {
					tokens = append(tokens, trimmed)
				}
			}
		}
	}
	return tokens
}

func (h *YouTubeHandler) searchInnerTube(ctx context.Context, query string) ([]YouTubeTrackDTO, error) {
	payload := map[string]any{
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB",
				"clientVersion": "2.20241126.01.00",
				"hl":            "id",
				"gl":            "ID",
			},
		},
		"query":  query,
		"params": "EgIQAQ==", // Videos only
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://www.youtube.com/youtubei/v1/search?prettyPrint=false", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://www.youtube.com")
	req.Header.Set("Referer", "https://www.youtube.com/")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

	resp, err := h.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("youtubei search status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}

	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	items := ExtractSearchResultsFromInnerTube(parsed, 15)
	if len(items) == 0 {
		return nil, errors.New("no videoRenderer results found")
	}
	return items, nil
}

// ExtractSearchResultsFromInnerTube walks an InnerTube /search JSON tree and extracts videoRenderer items.
func ExtractSearchResultsFromInnerTube(root any, limit int) []YouTubeTrackDTO {
	seen := make(map[string]bool)
	out := make([]YouTubeTrackDTO, 0, limit)

	var walk func(node any)
	walk = func(node any) {
		if len(out) >= limit {
			return
		}
		switch v := node.(type) {
		case []any:
			for _, item := range v {
				walk(item)
				if len(out) >= limit {
					return
				}
			}
		case map[string]any:
			if vr, ok := v["videoRenderer"].(map[string]any); ok {
				if dto, ok := parseVideoRenderer(vr); ok && !seen[dto.VideoID] {
					seen[dto.VideoID] = true
					out = append(out, dto)
					return
				}
			}
			for _, child := range v {
				walk(child)
				if len(out) >= limit {
					return
				}
			}
		}
	}
	walk(root)
	return out
}

func parseVideoRenderer(vr map[string]any) (YouTubeTrackDTO, bool) {
	vid, _ := vr["videoId"].(string)
	if !ytVideoIDRegex.MatchString(vid) {
		return YouTubeTrackDTO{}, false
	}

	title := extractRunsText(vr["title"])
	if title == "" {
		return YouTubeTrackDTO{}, false
	}
	artist := extractRunsText(vr["ownerText"])
	if artist == "" {
		artist = extractRunsText(vr["longBylineText"])
	}
	if artist == "" {
		artist = "YouTube"
	}

	durText := ""
	if lt, ok := vr["lengthText"].(map[string]any); ok {
		durText, _ = lt["simpleText"].(string)
	}
	durSec := parseDurationClock(durText)
	if durSec <= 0 {
		return YouTubeTrackDTO{}, false // skip livestreams without finite duration
	}

	thumb := fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", vid)
	if th, ok := vr["thumbnail"].(map[string]any); ok {
		if arr, ok := th["thumbnails"].([]any); ok && len(arr) > 0 {
			if last, ok := arr[len(arr)-1].(map[string]any); ok {
				if u, ok := last["url"].(string); ok && strings.HasPrefix(u, "http") {
					thumb = u
				}
			}
		}
	}

	return YouTubeTrackDTO{
		VideoID:         vid,
		Title:           title,
		Artist:          artist,
		DurationSeconds: durSec,
		ThumbnailURL:    thumb,
	}, true
}

func extractRunsText(raw any) string {
	m, ok := raw.(map[string]any)
	if !ok {
		return ""
	}
	if simple, ok := m["simpleText"].(string); ok && strings.TrimSpace(simple) != "" {
		return strings.TrimSpace(simple)
	}
	runs, ok := m["runs"].([]any)
	if !ok {
		return ""
	}
	var b strings.Builder
	for _, r := range runs {
		if rm, ok := r.(map[string]any); ok {
			if txt, ok := rm["text"].(string); ok {
				b.WriteString(txt)
			}
		}
	}
	return strings.TrimSpace(b.String())
}

func parseDurationClock(text string) int {
	text = strings.TrimSpace(text)
	if text == "" {
		return 0
	}
	parts := strings.FieldsFunc(text, func(r rune) bool {
		return r == ':' || r == '.'
	})
	if len(parts) < 2 || len(parts) > 3 {
		return 0
	}
	total := 0
	for _, p := range parts {
		n, err := strconv.Atoi(strings.TrimSpace(p))
		if err != nil || n < 0 {
			return 0
		}
		total = total*60 + n
	}
	return total
}

func truncateRunes(s string, maxRunes int) string {
	if utf8.RuneCountInString(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	return string(runes[:maxRunes])
}

// RadioNext handles GET /api/youtube/radio?videoId=...&title=...&artist=...&exclude=...
// returning related YouTube Music tracks for continuous radio autoplay.
func (h *YouTubeHandler) RadioNext(w http.ResponseWriter, r *http.Request) {
	videoID := strings.TrimSpace(r.URL.Query().Get("videoId"))
	title := strings.TrimSpace(r.URL.Query().Get("title"))
	artist := strings.TrimSpace(r.URL.Query().Get("artist"))
	excludeRaw := strings.TrimSpace(r.URL.Query().Get("exclude"))

	exclude := make(map[string]bool)
	if ytVideoIDRegex.MatchString(videoID) {
		exclude[videoID] = true
	} else {
		videoID = ""
	}
	if excludeRaw != "" {
		for _, part := range strings.Split(excludeRaw, ",") {
			id := strings.TrimSpace(part)
			if id != "" {
				exclude[id] = true
			}
		}
	}

	var results []YouTubeTrackDTO
	if videoID != "" {
		if items, err := h.fetchYouTubeMusicRadio(r.Context(), videoID, exclude); err == nil && len(items) > 0 {
			results = items
		} else if err != nil {
			log.Printf("YTMUSIC_RADIO_NEXT_WARN: %v", err)
		}
	}

	if len(results) == 0 {
		query := strings.TrimSpace(artist + " " + title)
		if artist != "" && len(strings.Fields(artist)) >= 1 {
			query = artist
		}
		if query == "" {
			query = "top hits music"
		}
		items, err := h.searchYouTubeMusic(r.Context(), query)
		if err != nil {
			log.Printf("YTMUSIC_RADIO_FALLBACK_ERROR: %v", err)
			httpx.Error(w, http.StatusBadGateway, "Gagal mengambil rekomendasi radio YouTube Music.")
			return
		}
		for _, item := range items {
			if !exclude[item.VideoID] {
				results = append(results, item)
			}
		}
		if len(results) == 0 {
			results = items
		}
	}

	httpx.JSON(w, http.StatusOK, results)
}

func (h *YouTubeHandler) fetchYouTubeMusicRadio(ctx context.Context, videoID string, exclude map[string]bool) ([]YouTubeTrackDTO, error) {
	payload := map[string]any{
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB_REMIX",
				"clientVersion": "1.20241127.01.00",
				"hl":            "en",
				"gl":            "ID",
			},
		},
		"videoId":     videoID,
		"playlistId":  "RDAMVM" + videoID,
		"isAudioOnly": true,
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://music.youtube.com/youtubei/v1/next?prettyPrint=false", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://music.youtube.com")
	req.Header.Set("Referer", "https://music.youtube.com/")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

	resp, err := h.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("ytmusic next status %d", resp.StatusCode)
	}

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 4*1024*1024))
	if err != nil {
		return nil, err
	}

	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, err
	}
	items := ExtractRadioResultsFromInnerTube(parsed, exclude, 15)
	if len(items) == 0 {
		return nil, errors.New("no playlistPanelVideoRenderer results found")
	}
	return items, nil
}

// ExtractRadioResultsFromInnerTube walks a YouTube Music /next JSON tree and extracts up-next radio tracks.
func ExtractRadioResultsFromInnerTube(root any, exclude map[string]bool, limit int) []YouTubeTrackDTO {
	seen := make(map[string]bool)
	out := make([]YouTubeTrackDTO, 0, limit)
	var walk func(node any)
	walk = func(node any) {
		if len(out) >= limit {
			return
		}
		switch v := node.(type) {
		case map[string]any:
			if renderer, ok := v["playlistPanelVideoRenderer"].(map[string]any); ok {
				if item, ok := parsePlaylistPanelVideoRenderer(renderer); ok {
					if !exclude[item.VideoID] && !seen[item.VideoID] {
						seen[item.VideoID] = true
						out = append(out, item)
					}
				}
			}
			for _, child := range v {
				walk(child)
			}
		case []any:
			for _, child := range v {
				walk(child)
			}
		}
	}
	walk(root)
	return out
}

func parsePlaylistPanelVideoRenderer(r map[string]any) (YouTubeTrackDTO, bool) {
	vid, _ := r["videoId"].(string)
	if !ytVideoIDRegex.MatchString(vid) {
		return YouTubeTrackDTO{}, false
	}
	title := extractRunsText(r["title"])
	if title == "" {
		return YouTubeTrackDTO{}, false
	}

	artist := "YouTube Music"
	if byline := extractRunsText(r["longBylineText"]); byline != "" {
		parts := strings.Split(byline, "•")
		if len(parts) > 0 && strings.TrimSpace(parts[0]) != "" {
			artist = strings.TrimSpace(parts[0])
		}
	} else if shortByline := extractRunsText(r["shortBylineText"]); shortByline != "" {
		artist = shortByline
	}

	durSec := parseDurationClock(extractRunsText(r["lengthText"]))
	thumb := fmt.Sprintf("https://i.ytimg.com/vi/%s/hqdefault.jpg", vid)
	if th, ok := r["thumbnail"].(map[string]any); ok {
		if thumbs, ok := th["thumbnails"].([]any); ok && len(thumbs) > 0 {
			if last, ok := thumbs[len(thumbs)-1].(map[string]any); ok {
				if u, ok := last["url"].(string); ok && strings.HasPrefix(u, "http") {
					thumb = u
				}
			}
		}
	}

	return YouTubeTrackDTO{
		VideoID:         vid,
		Title:           title,
		Artist:          artist,
		DurationSeconds: durSec,
		ThumbnailURL:    thumb,
	}, true
}
