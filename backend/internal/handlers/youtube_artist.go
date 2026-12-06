package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

var (
	artistBrowseIDRegex  = regexp.MustCompile(`^UC[A-Za-z0-9_-]{10,}$`)
	releaseBrowseIDRegex = regexp.MustCompile(`^[A-Za-z0-9_-]{6,80}$`)
	yearRegex            = regexp.MustCompile(`\b(19\d{2}|20\d{2})\b`)
)

// ArtistReleaseDTO represents an album, EP, or single released by an artist on YouTube Music.
type ArtistReleaseDTO struct {
	BrowseID     string `json:"browseId"`
	Title        string `json:"title"`
	Subtitle     string `json:"subtitle"`
	Year         string `json:"year"`
	Type         string `json:"type"`
	ThumbnailURL string `json:"thumbnailUrl"`
}

// ArtistProfileDTO holds an artist's profile metadata, popular songs, and released albums/singles.
type ArtistProfileDTO struct {
	Name        string             `json:"name"`
	BrowseID    string             `json:"browseId,omitempty"`
	Description string             `json:"description"`
	Subscribers string             `json:"subscribers"`
	AvatarURL   string             `json:"avatarUrl"`
	BannerURL   string             `json:"bannerUrl"`
	Songs       []GoogleSongDTO    `json:"songs"`
	Releases    []ArtistReleaseDTO `json:"releases"`
}

// ReleaseDetailDTO holds tracklist details for an album/single browseId.
type ReleaseDetailDTO struct {
	BrowseID     string          `json:"browseId"`
	Title        string          `json:"title"`
	Artist       string          `json:"artist"`
	Year         string          `json:"year"`
	ThumbnailURL string          `json:"thumbnailUrl"`
	Songs        []GoogleSongDTO `json:"songs"`
}

type cachedArtistEntry struct {
	profile ArtistProfileDTO
	at      time.Time
}

var (
	artistCacheMu sync.RWMutex
	artistCache   = map[string]cachedArtistEntry{}
)

// ArtistProfile handles GET /api/youtube/artist?name=...&browseId=...
func (h *YouTubeHandler) ArtistProfile(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.URL.Query().Get("name"))
	browseID := strings.TrimSpace(r.URL.Query().Get("browseId"))
	if name == "" && browseID == "" {
		writeJSONError(w, http.StatusBadRequest, "Nama artis atau browseId wajib diisi.")
		return
	}
	if browseID != "" && !artistBrowseIDRegex.MatchString(browseID) {
		browseID = ""
	}

	cacheKey := strings.ToLower(browseID)
	if cacheKey == "" {
		cacheKey = "name:" + strings.ToLower(name)
	}

	artistCacheMu.RLock()
	if entry, ok := artistCache[cacheKey]; ok && time.Since(entry.at) < 15*time.Minute {
		prof := entry.profile
		artistCacheMu.RUnlock()
		prof.Songs = h.attachFavorites(r.Context(), r, copySongs(prof.Songs))
		writeJSON(w, http.StatusOK, prof)
		return
	}
	artistCacheMu.RUnlock()

	ctx := r.Context()
	if browseID == "" && name != "" {
		if resolvedID, err := h.findArtistBrowseID(ctx, name); err == nil && resolvedID != "" {
			browseID = resolvedID
		}
	}

	profile := ArtistProfileDTO{
		Name:     name,
		BrowseID: browseID,
		Songs:    []GoogleSongDTO{},
		Releases: []ArtistReleaseDTO{},
	}

	if browseID != "" {
		if root, err := h.browseYouTubeMusic(ctx, browseID, ""); err == nil {
			profile = ExtractArtistProfileFromInnerTube(root, name, browseID)
		}
	}

	// Supplement with live YouTube Music search if artist shelf has few songs
	if len(profile.Songs) < 12 && profile.Name != "" {
		if found, err := h.searchYouTubeMusic(ctx, profile.Name); err == nil && len(found) > 0 {
			seen := make(map[string]bool, len(profile.Songs))
			for _, s := range profile.Songs {
				seen[s.ID] = true
			}
			extra := toGoogleSongs(found, "YouTube Music")
			nameLower := strings.ToLower(profile.Name)
			// Prioritize tracks matching the artist name first
			var matching, others []GoogleSongDTO
			for _, s := range extra {
				if seen[s.ID] {
					continue
				}
				seen[s.ID] = true
				if strings.Contains(strings.ToLower(s.Artist), nameLower) {
					matching = append(matching, s)
				} else {
					others = append(others, s)
				}
			}
			for _, s := range append(matching, others...) {
				if len(profile.Songs) >= 20 {
					break
				}
				profile.Songs = append(profile.Songs, s)
			}
		}
	}

	if profile.AvatarURL == "" && len(profile.Songs) > 0 {
		profile.AvatarURL = profile.Songs[0].ThumbnailURL
	}
	if profile.BannerURL == "" {
		profile.BannerURL = profile.AvatarURL
	}

	artistCacheMu.Lock()
	if len(artistCache) >= 80 {
		artistCache = map[string]cachedArtistEntry{}
	}
	artistCache[cacheKey] = cachedArtistEntry{profile: profile, at: time.Now()}
	artistCacheMu.Unlock()

	profile.Songs = h.attachFavorites(ctx, r, copySongs(profile.Songs))
	writeJSON(w, http.StatusOK, profile)
}

// ReleaseTracks handles GET /api/youtube/release?id=...&title=...&artist=...
func (h *YouTubeHandler) ReleaseTracks(w http.ResponseWriter, r *http.Request) {
	browseID := strings.TrimSpace(r.URL.Query().Get("id"))
	fallbackTitle := strings.TrimSpace(r.URL.Query().Get("title"))
	fallbackArtist := strings.TrimSpace(r.URL.Query().Get("artist"))
	if browseID == "" || !releaseBrowseIDRegex.MatchString(browseID) {
		writeJSONError(w, http.StatusBadRequest, "ID rilisan tidak valid.")
		return
	}

	root, err := h.browseYouTubeMusic(r.Context(), browseID, "")
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "Gagal memuat daftar lagu rilisan dari YouTube Music.")
		return
	}

	detail := ExtractReleaseFromInnerTube(root, browseID, fallbackTitle, fallbackArtist)
	detail.Songs = h.attachFavorites(r.Context(), r, detail.Songs)
	writeJSON(w, http.StatusOK, detail)
}

func (h *YouTubeHandler) findArtistBrowseID(ctx context.Context, artistName string) (string, error) {
	payload := map[string]any{
		"context": map[string]any{
			"client": map[string]any{
				"clientName":    "WEB_REMIX",
				"clientVersion": "1.20241127.01.00",
				"hl":            "id",
				"gl":            "ID",
			},
		},
		"query": artistName,
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		"https://music.youtube.com/youtubei/v1/search?prettyPrint=false",
		bytes.NewReader(bodyBytes),
	)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://music.youtube.com")
	req.Header.Set("Referer", "https://music.youtube.com/")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

	resp, err := h.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", nil
	}
	var root any
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4*1024*1024)).Decode(&root); err != nil {
		return "", err
	}
	return ExtractArtistBrowseIDFromSearch(root, artistName), nil
}

// ExtractArtistBrowseIDFromSearch extracts the best-matching YouTube Music artist channel browseId (UC...).
func ExtractArtistBrowseIDFromSearch(root any, targetName string) string {
	targetLower := strings.ToLower(strings.TrimSpace(targetName))
	var exactMatch, artistPageMatch, firstUC string

	var walk func(node any)
	walk = func(node any) {
		if exactMatch != "" {
			return
		}
		switch v := node.(type) {
		case map[string]any:
			if be, ok := v["browseEndpoint"].(map[string]any); ok {
				bid, _ := be["browseId"].(string)
				if artistBrowseIDRegex.MatchString(bid) {
					pageType := extractBrowsePageType(be)
					if firstUC == "" {
						firstUC = bid
					}
					if pageType == "MUSIC_PAGE_TYPE_ARTIST" {
						if artistPageMatch == "" {
							artistPageMatch = bid
						}
					}
				}
			}
			// Check card / list item title paired with artist browseId
			if renderer, ok := v["musicCardShelfRenderer"].(map[string]any); ok {
				title := strings.ToLower(extractRunsText(renderer["title"]))
				if bid := findFirstUCBrowseID(renderer["title"]); bid != "" {
					if targetLower != "" && (title == targetLower || strings.Contains(title, targetLower)) {
						exactMatch = bid
						return
					}
					if artistPageMatch == "" {
						artistPageMatch = bid
					}
				}
			}
			if renderer, ok := v["musicResponsiveListItemRenderer"].(map[string]any); ok {
				if bid := findFirstUCBrowseID(renderer["navigationEndpoint"]); bid != "" {
					txt := strings.ToLower(extractFirstFlexColumnText(renderer))
					if targetLower != "" && (txt == targetLower || strings.Contains(txt, targetLower)) {
						exactMatch = bid
						return
					}
					if artistPageMatch == "" {
						artistPageMatch = bid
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

	if exactMatch != "" {
		return exactMatch
	}
	if artistPageMatch != "" {
		return artistPageMatch
	}
	return firstUC
}

// ExtractArtistProfileFromInnerTube parses an artist's InnerTube browse JSON into ArtistProfileDTO.
func ExtractArtistProfileFromInnerTube(root any, fallbackName, browseID string) ArtistProfileDTO {
	profile := ArtistProfileDTO{
		Name:     fallbackName,
		BrowseID: browseID,
		Songs:    []GoogleSongDTO{},
		Releases: []ArtistReleaseDTO{},
	}

	// Extract header metadata
	var walkHeader func(node any)
	walkHeader = func(node any) {
		switch v := node.(type) {
		case map[string]any:
			for _, key := range []string{"musicImmersiveHeaderRenderer", "musicVisualHeaderRenderer"} {
				if hdr, ok := v[key].(map[string]any); ok {
					if t := extractRunsText(hdr["title"]); t != "" {
						profile.Name = t
					}
					if d := extractRunsText(hdr["description"]); d != "" {
						profile.Description = d
					}
					if subBtn, ok := hdr["subscriptionButton"].(map[string]any); ok {
						if sbr, ok := subBtn["subscribeButtonRenderer"].(map[string]any); ok {
							if s := extractRunsText(sbr["longSubscriberCountText"]); s != "" {
								profile.Subscribers = s
							} else if s := extractRunsText(sbr["subscriberCountText"]); s != "" {
								profile.Subscribers = s
							}
						}
					}
					if thumbs := extractLargestThumbnailURL(hdr["thumbnail"]); thumbs != "" {
						profile.BannerURL = thumbs
						profile.AvatarURL = thumbs
					}
					if fg := extractLargestThumbnailURL(hdr["foregroundThumbnail"]); fg != "" {
						profile.AvatarURL = fg
					}
					return
				}
			}
			for _, child := range v {
				walkHeader(child)
			}
		case []any:
			for _, child := range v {
				walkHeader(child)
			}
		}
	}
	walkHeader(root)

	// Extract top songs directly from artist page
	rawTracks := ExtractMusicResultsFromInnerTube(root, 20)
	for i := range rawTracks {
		if rawTracks[i].Artist == "" || rawTracks[i].Artist == "YouTube Music" {
			if profile.Name != "" {
				rawTracks[i].Artist = profile.Name
			}
		}
	}
	profile.Songs = toGoogleSongs(rawTracks, "YouTube Music")

	// Extract released albums / singles from carousel shelves
	seenRel := map[string]bool{}
	var walkReleases func(node any)
	walkReleases = func(node any) {
		if len(profile.Releases) >= 18 {
			return
		}
		switch v := node.(type) {
		case map[string]any:
			if item, ok := v["musicTwoRowItemRenderer"].(map[string]any); ok {
				rel, valid := parseArtistReleaseItem(item)
				if valid && !seenRel[rel.BrowseID] {
					seenRel[rel.BrowseID] = true
					profile.Releases = append(profile.Releases, rel)
				}
			}
			for _, child := range v {
				walkReleases(child)
			}
		case []any:
			for _, child := range v {
				walkReleases(child)
			}
		}
	}
	walkReleases(root)

	return profile
}

// ExtractReleaseFromInnerTube parses an album/single browse JSON into ReleaseDetailDTO.
func ExtractReleaseFromInnerTube(root any, browseID, fallbackTitle, fallbackArtist string) ReleaseDetailDTO {
	detail := ReleaseDetailDTO{
		BrowseID: browseID,
		Title:    fallbackTitle,
		Artist:   fallbackArtist,
		Songs:    []GoogleSongDTO{},
	}

	var walkHeader func(node any)
	walkHeader = func(node any) {
		switch v := node.(type) {
		case map[string]any:
			for _, key := range []string{"musicResponsiveHeaderRenderer", "musicDetailHeaderRenderer"} {
				if hdr, ok := v[key].(map[string]any); ok {
					if t := extractRunsText(hdr["title"]); t != "" {
						detail.Title = t
					}
					if sub := extractRunsText(hdr["subtitle"]); sub != "" {
						if y := yearRegex.FindString(sub); y != "" {
							detail.Year = y
						}
					}
					if strap := extractRunsText(hdr["straplineTextOne"]); strap != "" {
						detail.Artist = strap
					}
					if thumb := extractLargestThumbnailURL(hdr["thumbnail"]); thumb != "" {
						detail.ThumbnailURL = thumb
					}
					return
				}
			}
			for _, child := range v {
				walkHeader(child)
			}
		case []any:
			for _, child := range v {
				walkHeader(child)
			}
		}
	}
	walkHeader(root)

	rawTracks := ExtractMusicResultsFromInnerTube(root, 40)
	for i := range rawTracks {
		if detail.Artist != "" && (rawTracks[i].Artist == "" || rawTracks[i].Artist == "YouTube Music") {
			rawTracks[i].Artist = detail.Artist
		}
		if detail.ThumbnailURL != "" && strings.Contains(rawTracks[i].ThumbnailURL, "hqdefault.jpg") {
			rawTracks[i].ThumbnailURL = detail.ThumbnailURL
		}
	}
	detail.Songs = toGoogleSongs(rawTracks, "YouTube Music")
	if detail.Title == "" {
		detail.Title = "Rilisan YouTube Music"
	}
	return detail
}

func parseArtistReleaseItem(item map[string]any) (ArtistReleaseDTO, bool) {
	nav, _ := item["navigationEndpoint"].(map[string]any)
	be, _ := nav["browseEndpoint"].(map[string]any)
	bid, _ := be["browseId"].(string)
	if bid == "" {
		return ArtistReleaseDTO{}, false
	}
	// Accept albums & singles (MPREb_*, OLAK5uy_*, VLOLAK5uy_*)
	if !strings.HasPrefix(bid, "MPREb_") && !strings.HasPrefix(bid, "OLAK5uy_") && !strings.HasPrefix(bid, "VLOLAK5uy_") {
		return ArtistReleaseDTO{}, false
	}
	title := extractRunsText(item["title"])
	if title == "" {
		return ArtistReleaseDTO{}, false
	}
	subtitle := extractRunsText(item["subtitle"])
	year := yearRegex.FindString(subtitle)
	relType := "Rilisan"
	subLower := strings.ToLower(subtitle)
	switch {
	case strings.Contains(subLower, "album"):
		relType = "Album"
	case strings.Contains(subLower, "ep"):
		relType = "EP"
	case strings.Contains(subLower, "single") || strings.Contains(subLower, "singel"):
		relType = "Single"
	}
	thumb := extractLargestThumbnailURL(item["thumbnailRenderer"])
	return ArtistReleaseDTO{
		BrowseID:     bid,
		Title:        title,
		Subtitle:     subtitle,
		Year:         year,
		Type:         relType,
		ThumbnailURL: thumb,
	}, true
}

func extractBrowsePageType(be map[string]any) string {
	cfg, _ := be["browseEndpointContextSupportedConfigs"].(map[string]any)
	mCfg, _ := cfg["browseEndpointContextMusicConfig"].(map[string]any)
	pt, _ := mCfg["pageType"].(string)
	return pt
}

func findFirstUCBrowseID(node any) string {
	switch v := node.(type) {
	case map[string]any:
		if be, ok := v["browseEndpoint"].(map[string]any); ok {
			if bid, _ := be["browseId"].(string); artistBrowseIDRegex.MatchString(bid) {
				return bid
			}
		}
		for _, child := range v {
			if res := findFirstUCBrowseID(child); res != "" {
				return res
			}
		}
	case []any:
		for _, child := range v {
			if res := findFirstUCBrowseID(child); res != "" {
				return res
			}
		}
	}
	return ""
}

func extractFirstFlexColumnText(renderer map[string]any) string {
	cols, _ := renderer["flexColumns"].([]any)
	if len(cols) == 0 {
		return ""
	}
	col0, _ := cols[0].(map[string]any)
	flex, _ := col0["musicResponsiveListItemFlexColumnRenderer"].(map[string]any)
	return extractRunsText(flex["text"])
}

func extractLargestThumbnailURL(raw any) string {
	var best string
	var walk func(node any)
	walk = func(node any) {
		switch v := node.(type) {
		case map[string]any:
			if arr, ok := v["thumbnails"].([]any); ok && len(arr) > 0 {
				if last, ok := arr[len(arr)-1].(map[string]any); ok {
					if u, ok := last["url"].(string); ok && strings.HasPrefix(u, "http") {
						best = u
						return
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
	walk(raw)
	return best
}

func copySongs(in []GoogleSongDTO) []GoogleSongDTO {
	out := make([]GoogleSongDTO, len(in))
	copy(out, in)
	return out
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}
