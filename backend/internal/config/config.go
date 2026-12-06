package config

import (
	"bufio"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Config holds runtime settings for the SonicCloud Go backend.
type Config struct {
	Port                    int
	DatabaseURL             string
	AuthSecret              string
	TokenEncKey             string
	CookieName              string
	CookieSecure            bool
	AllowedOrigins          []string
	FrontendOrigin          string
	GoogleClientID          string
	GoogleClientSecret      string
	GoogleRedirectURL       string
	GeminiAPIKey            string
	GeminiModel             string
	GeminiBaseURL           string
	JamMaxMembers           int
	JamStateHeartbeatMs     int
	JamPlayLeadMs           int
	JamDisconnectGraceMs    int64
	JamEmptyPartyTTLMs      int64
	JamPartyMaxAgeMs        int64
	JamControlRatePerSecond float64
	JamFrameRatePerSecond   float64
	JamMaxUpcomingQueue     int
	JamMaxQueueLength       int
	JamMaxParties           int
	JamCreateRatePerMinute  int
	JamRateLimitMaxEntries  int
	JamWebSocketMaxBytes    int64
	JamConnectionIdleMs     int64
	JamTrustProxy           bool
}

// Load reads configuration from environment variables (loading .env files if present).
func Load() Config {
	loadDotEnvIfUnset(".env")
	loadDotEnvIfUnset(filepath.Join("..", ".env"))

	port := getInt("PORT", 8000)
	if p := getInt("GO_PORT", 0); p > 0 {
		port = p
	}

	cookieSecure := strings.EqualFold(os.Getenv("COOKIE_SECURE"), "true") ||
		strings.HasPrefix(os.Getenv("AUTH_URL"), "https://")

	origins := getCSV("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
	if jamOrigins := getCSV("JAM_ALLOWED_ORIGINS", ""); len(jamOrigins) > 0 {
		for _, o := range jamOrigins {
			origins = appendUnique(origins, o)
		}
	}
	frontendOrigin := strings.TrimRight(strings.TrimSpace(os.Getenv("AUTH_URL")), "/")
	if frontendOrigin != "" {
		origins = appendUnique(origins, frontendOrigin)
	} else {
		frontendOrigin = "http://localhost:3000"
	}

	maxUpcoming := getInt("JAM_MAX_UPCOMING_QUEUE", 25)
	authSecret := strings.TrimSpace(os.Getenv("AUTH_SECRET"))
	tokenEncKey := strings.TrimSpace(os.Getenv("TOKEN_ENC_KEY"))
	if tokenEncKey == "" {
		tokenEncKey = authSecret
	}

	geminiAPIKey := strings.TrimSpace(os.Getenv("GEMINI_API_KEY"))
	if geminiAPIKey == "" {
		geminiAPIKey = strings.TrimSpace(os.Getenv("GOOGLE_AI_API_KEY"))
	}
	geminiModel := getString("GEMINI_MODEL", "gemini-flash-lite-latest")
	geminiBaseURL := strings.TrimRight(getString("GEMINI_API_BASE_URL", "https://generativelanguage.googleapis.com"), "/")

	return Config{
		Port:                    port,
		DatabaseURL:             strings.TrimSpace(os.Getenv("DATABASE_URL")),
		AuthSecret:              authSecret,
		TokenEncKey:             tokenEncKey,
		CookieName:              getString("AUTH_COOKIE_NAME", "soniccloud_session"),
		CookieSecure:            cookieSecure,
		AllowedOrigins:          origins,
		FrontendOrigin:          frontendOrigin,
		GoogleClientID:          strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		GoogleClientSecret:      strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		GoogleRedirectURL:       strings.TrimSpace(os.Getenv("GOOGLE_REDIRECT_URL")),
		GeminiAPIKey:            geminiAPIKey,
		GeminiModel:             geminiModel,
		GeminiBaseURL:           geminiBaseURL,
		JamMaxMembers:           getInt("JAM_MAX_MEMBERS", 5),
		JamStateHeartbeatMs:     getInt("JAM_STATE_HEARTBEAT_MS", 5000),
		JamPlayLeadMs:           getInt("JAM_PLAY_LEAD_MS", 350),
		JamDisconnectGraceMs:    int64(getInt("JAM_DISCONNECT_GRACE_MS", 45000)),
		JamEmptyPartyTTLMs:      int64(getInt("JAM_EMPTY_PARTY_TTL_MS", 120000)),
		JamPartyMaxAgeMs:        int64(getInt("JAM_PARTY_MAX_AGE_MS", 12*60*60*1000)),
		JamControlRatePerSecond: float64(getInt("JAM_CONTROL_RATE_PER_SECOND", 25)),
		JamFrameRatePerSecond:   float64(getInt("JAM_FRAME_RATE_PER_SECOND", 30)),
		JamMaxUpcomingQueue:     maxUpcoming,
		JamMaxQueueLength:       getInt("JAM_MAX_QUEUE_LENGTH", 1+maxUpcoming),
		JamMaxParties:           getInt("JAM_MAX_PARTIES", 50),
		JamCreateRatePerMinute:  getInt("JAM_CREATE_RATE_PER_MINUTE", 10),
		JamRateLimitMaxEntries:  getInt("JAM_RATE_LIMIT_MAX_ENTRIES", 10000),
		JamWebSocketMaxBytes:    int64(getInt("JAM_WEBSOCKET_MAX_BYTES", 16*1024)),
		JamConnectionIdleMs:     int64(getInt("JAM_CONNECTION_IDLE_MS", 15*60*1000)),
		JamTrustProxy:           strings.EqualFold(os.Getenv("JAM_TRUST_PROXY"), "true"),
	}
}

// IsAllowedOrigin returns true when the request Origin matches the configured allowlist.
func (c Config) IsAllowedOrigin(origin string) bool {
	for _, allowed := range c.AllowedOrigins {
		if origin == allowed {
			return true
		}
	}
	return false
}

func loadDotEnvIfUnset(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		idx := strings.IndexByte(line, '=')
		if idx <= 0 {
			continue
		}
		key := strings.TrimSpace(line[:idx])
		val := strings.TrimSpace(line[idx+1:])
		if len(val) >= 2 && ((val[0] == '"' && val[len(val)-1] == '"') || (val[0] == '\'' && val[len(val)-1] == '\'')) {
			val = val[1 : len(val)-1]
		}
		if key != "" && os.Getenv(key) == "" {
			_ = os.Setenv(key, val)
		}
	}
}

func getString(key, fallback string) string {
	val := strings.TrimSpace(os.Getenv(key))
	if val == "" {
		return fallback
	}
	return val
}

func getInt(key string, fallback int) int {
	val := strings.TrimSpace(os.Getenv(key))
	if val == "" {
		return fallback
	}
	n, err := strconv.Atoi(val)
	if err != nil {
		return fallback
	}
	return n
}

func getCSV(key, fallback string) []string {
	val := strings.TrimSpace(os.Getenv(key))
	if val == "" {
		val = fallback
	}
	if val == "" {
		return nil
	}
	var out []string
	for _, part := range strings.Split(val, ",") {
		trimmed := strings.TrimRight(strings.TrimSpace(part), "/")
		if trimmed != "" {
			out = appendUnique(out, trimmed)
		}
	}
	return out
}

func appendUnique(items []string, value string) []string {
	for _, existing := range items {
		if existing == value {
			return items
		}
	}
	return append(items, value)
}
