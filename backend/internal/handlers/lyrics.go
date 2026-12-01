package handlers

import (
	"context"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"soniccloud/backend/internal/httpx"
)

var (
	lrclibNoiseRegex = regexp.MustCompile(`(?i)\((?:from|feat\.?|ft\.?|official|lyrical|video|audio|remix|live|mv)[^)]*\)|\[[^\]]*\]|\b(?:official\s+(?:music\s+)?(?:video|audio)|lyrical(?:\s+video)?|full\s+song|4k\s+video|hd\s+video)\b`)
	lrcLineRegex     = regexp.MustCompile(`^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$`)
)

// LyricsHandler fetches synced or plain lyrics from LRCLIB.
type LyricsHandler struct {
	http *http.Client
}

// NewLyricsHandler constructs a LyricsHandler.
func NewLyricsHandler() *LyricsHandler {
	return &LyricsHandler{
		http: &http.Client{Timeout: 8 * time.Second},
	}
}

// LyricLine represents a single timestamped lyric line.
type LyricLine struct {
	TimeMs int64  `json:"timeMs"`
	Text   string `json:"text"`
}

type lrclibRecord struct {
	TrackName    string  `json:"trackName"`
	ArtistName   string  `json:"artistName"`
	Duration     float64 `json:"duration"`
	SyncedLyrics string  `json:"syncedLyrics"`
	PlainLyrics  string  `json:"plainLyrics"`
}

// Get handles GET /api/lyrics?title=...&artist=...&duration=...
func (h *LyricsHandler) Get(w http.ResponseWriter, r *http.Request) {
	rawTitle := strings.TrimSpace(r.URL.Query().Get("title"))
	rawArtist := strings.TrimSpace(r.URL.Query().Get("artist"))
	if rawTitle == "" {
		httpx.Error(w, http.StatusBadRequest, "Judul lagu wajib diisi.")
		return
	}

	durationSec, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("duration")))
	title := cleanLyricsQuery(rawTitle)
	artist := cleanLyricsQuery(rawArtist)

	// Handle "Artist - Title" YouTube titles when artist is generic channel name.
	if parts := strings.SplitN(title, " - ", 2); len(parts) == 2 && strings.TrimSpace(parts[1]) != "" {
		if artist == "" || strings.Contains(strings.ToLower(artist), "youtube") || strings.Contains(strings.ToLower(artist), "topic") {
			artist = strings.TrimSpace(parts[0])
			title = strings.TrimSpace(parts[1])
		}
	}

	rec, err := h.lookupLRCLIB(r.Context(), title, artist, durationSec)
	if err != nil || rec == nil {
		httpx.JSON(w, http.StatusOK, map[string]any{
			"found":  false,
			"synced": []LyricLine{},
			"plain":  "",
		})
		return
	}

	synced := ParseLRC(rec.SyncedLyrics)
	httpx.JSON(w, http.StatusOK, map[string]any{
		"found":      len(synced) > 0 || strings.TrimSpace(rec.PlainLyrics) != "",
		"trackName":  rec.TrackName,
		"artistName": rec.ArtistName,
		"synced":     synced,
		"plain":      strings.TrimSpace(rec.PlainLyrics),
	})
}

func (h *LyricsHandler) lookupLRCLIB(ctx context.Context, title, artist string, durationSec int) (*lrclibRecord, error) {
	if durationSec > 0 && artist != "" {
		q := url.Values{}
		q.Set("track_name", title)
		q.Set("artist_name", artist)
		q.Set("duration", strconv.Itoa(durationSec))
		if rec, err := h.fetchSingle(ctx, "https://lrclib.net/api/get?"+q.Encode()); err == nil && rec != nil {
			if strings.TrimSpace(rec.SyncedLyrics) != "" || strings.TrimSpace(rec.PlainLyrics) != "" {
				return rec, nil
			}
		}
	}

	q := url.Values{}
	q.Set("track_name", title)
	if artist != "" {
		q.Set("artist_name", artist)
	}
	hits, err := h.fetchList(ctx, "https://lrclib.net/api/search?"+q.Encode())
	if err != nil || len(hits) == 0 {
		// Retry with combined q when artist-specific query returned nothing.
		q2 := url.Values{}
		q2.Set("q", strings.TrimSpace(title+" "+artist))
		hits, err = h.fetchList(ctx, "https://lrclib.net/api/search?"+q2.Encode())
		if err != nil || len(hits) == 0 {
			return nil, err
		}
	}

	sort.SliceStable(hits, func(i, j int) bool {
		hasSyncI := strings.TrimSpace(hits[i].SyncedLyrics) != ""
		hasSyncJ := strings.TrimSpace(hits[j].SyncedLyrics) != ""
		if hasSyncI != hasSyncJ {
			return hasSyncI
		}
		if durationSec > 0 {
			di := math.Abs(hits[i].Duration - float64(durationSec))
			dj := math.Abs(hits[j].Duration - float64(durationSec))
			return di < dj
		}
		return false
	})

	for i := range hits {
		if strings.TrimSpace(hits[i].SyncedLyrics) != "" || strings.TrimSpace(hits[i].PlainLyrics) != "" {
			return &hits[i], nil
		}
	}
	return nil, nil
}

func (h *LyricsHandler) fetchSingle(ctx context.Context, endpoint string) (*lrclibRecord, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "SonicCloud/1.0 (https://github.com/soniccloud)")
	resp, err := h.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, nil
	}
	var rec lrclibRecord
	if err := json.NewDecoder(io.LimitReader(resp.Body, 512*1024)).Decode(&rec); err != nil {
		return nil, err
	}
	return &rec, nil
}

func (h *LyricsHandler) fetchList(ctx context.Context, endpoint string) ([]lrclibRecord, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "SonicCloud/1.0 (https://github.com/soniccloud)")
	resp, err := h.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, nil
	}
	var items []lrclibRecord
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1024*1024)).Decode(&items); err != nil {
		return nil, err
	}
	return items, nil
}

func cleanLyricsQuery(s string) string {
	cleaned := lrclibNoiseRegex.ReplaceAllString(s, " ")
	if before, _, ok := strings.Cut(cleaned, " | "); ok {
		cleaned = before
	}
	cleaned = strings.Join(strings.Fields(cleaned), " ")
	if cleaned == "" {
		return strings.TrimSpace(s)
	}
	return cleaned
}

// ParseLRC parses standard [mm:ss.xx] LRC strings into sorted LyricLine entries.
func ParseLRC(raw string) []LyricLine {
	if strings.TrimSpace(raw) == "" {
		return []LyricLine{}
	}
	out := make([]LyricLine, 0)
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		m := lrcLineRegex.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		mins, err1 := strconv.ParseInt(m[1], 10, 64)
		secs, err2 := strconv.ParseInt(m[2], 10, 64)
		if err1 != nil || err2 != nil {
			continue
		}
		var ms int64
		if m[3] != "" {
			frac, err3 := strconv.ParseInt(m[3], 10, 64)
			if err3 == nil {
				switch len(m[3]) {
				case 1:
					ms = frac * 100
				case 2:
					ms = frac * 10
				default:
					ms = frac
				}
			}
		}
		text := strings.TrimSpace(m[4])
		if text == "" {
			text = "♪"
		}
		out = append(out, LyricLine{
			TimeMs: mins*60_000 + secs*1000 + ms,
			Text:   text,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].TimeMs < out[j].TimeMs
	})
	return out
}
