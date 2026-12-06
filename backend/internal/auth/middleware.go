package auth

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"soniccloud/backend/internal/config"
	"soniccloud/backend/internal/httpx"
)

// User represents the authenticated, active user loaded from PostgreSQL.
type User struct {
	ID              string  `json:"id"`
	Email           string  `json:"email"`
	DisplayName     string  `json:"displayName"`
	Role            string  `json:"role"`
	IsActive        bool    `json:"isActive"`
	AvatarURL       *string `json:"avatarUrl,omitempty"`
	GoogleConnected bool    `json:"googleConnected"`
}

type contextKey string

const userContextKey contextKey = "auth_user"

// Service handles JWT authentication and active-user lookup against PostgreSQL.
type Service struct {
	cfg config.Config
	db  *pgxpool.Pool
}

// NewService constructs an auth Service.
func NewService(cfg config.Config, db *pgxpool.Pool) *Service {
	return &Service{cfg: cfg, db: db}
}

// ResolveUser extracts the JWT from Authorization header or session cookie,
// verifies it, and ensures the user still exists and is active.
func (s *Service) ResolveUser(r *http.Request) (*User, bool) {
	tokenStr := extractToken(r, s.cfg.CookieName)
	if tokenStr == "" {
		return nil, false
	}

	claims, err := ParseToken(s.cfg.AuthSecret, tokenStr)
	if err != nil || !httpx.IsUUID(claims.UserID) {
		return nil, false
	}

	var u User
	err = s.db.QueryRow(
		r.Context(),
		`SELECT id::text, email, display_name, role::text, is_active,
		        CASE
		          WHEN custom_avatar_url IS NOT NULL AND custom_avatar_url LIKE 'data:image/%'
		            THEN '/api/avatars/' || id::text || '?v=' || EXTRACT(EPOCH FROM updated_at)::bigint::text
		          ELSE COALESCE(NULLIF(custom_avatar_url, ''), google_avatar_url)
		        END,
		        (google_sub IS NOT NULL AND google_access_token IS NOT NULL)
		 FROM users WHERE id = $1::uuid`,
		claims.UserID,
	).Scan(&u.ID, &u.Email, &u.DisplayName, &u.Role, &u.IsActive, &u.AvatarURL, &u.GoogleConnected)
	if err != nil || !u.IsActive {
		return nil, false
	}

	return &u, true
}

// RequireUser wraps a handler and enforces an authenticated active user.
func (s *Service) RequireUser(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, ok := s.ResolveUser(r)
		if !ok {
			httpx.Error(w, http.StatusUnauthorized, "Silakan login terlebih dahulu.")
			return
		}
		ctx := context.WithValue(r.Context(), userContextKey, u)
		next(w, r.WithContext(ctx))
	}
}

// RequireAdmin wraps a handler and enforces an authenticated active ADMIN user.
func (s *Service) RequireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.RequireUser(func(w http.ResponseWriter, r *http.Request) {
		u := CurrentUser(r.Context())
		if u == nil || u.Role != "ADMIN" {
			httpx.Error(w, http.StatusForbidden, "Akses khusus administrator.")
			return
		}
		next(w, r)
	})
}

// CurrentUser returns the authenticated user stored in ctx, or nil.
func CurrentUser(ctx context.Context) *User {
	u, _ := ctx.Value(userContextKey).(*User)
	return u
}

func extractToken(r *http.Request, cookieName string) string {
	authz := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authz) > 7 && strings.EqualFold(authz[:7], "Bearer ") {
		if tok := strings.TrimSpace(authz[7:]); tok != "" {
			return tok
		}
	}
	if cookieName != "" {
		if c, err := r.Cookie(cookieName); err == nil && strings.TrimSpace(c.Value) != "" {
			return strings.TrimSpace(c.Value)
		}
	}
	return ""
}
