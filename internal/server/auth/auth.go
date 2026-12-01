// Package auth implements password hashing and cookie sessions.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const (
	CookieName = "acs_session"
	sessionTTL = 7 * 24 * time.Hour

	argonTime    = 2
	argonMemory  = 64 * 1024
	argonThreads = 2
	argonKeyLen  = 32
)

type ctxKey struct{}

// HashPassword returns an encoded argon2id hash.
func HashPassword(password string) string {
	salt := RandomBytes(16)
	key := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, argonKeyLen)
	return fmt.Sprintf("$argon2id$v=19$m=%d,t=%d,p=%d$%s$%s", argonMemory, argonTime, argonThreads,
		base64.RawStdEncoding.EncodeToString(salt), base64.RawStdEncoding.EncodeToString(key))
}

func VerifyPassword(encoded, password string) bool {
	parts := strings.Split(encoded, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var memory, iterations uint32
	var threads uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &memory, &iterations, &threads); err != nil {
		return false
	}
	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil {
		return false
	}
	want, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, iterations, memory, threads, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

func RandomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}

// RandomToken returns a URL-safe random string.
func RandomToken(n int) string {
	return base64.RawURLEncoding.EncodeToString(RandomBytes(n))
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

type Manager struct {
	store   *store.Store
	secure  bool
	origins []string
}

func NewManager(st *store.Store, secureCookie bool, allowedOrigins []string) *Manager {
	return &Manager{store: st, secure: secureCookie, origins: allowedOrigins}
}

// ErrInvalidCredentials is returned for an unknown user or a wrong password.
var ErrInvalidCredentials = errors.New("invalid credentials")

// dummyHash is checked for unknown users, so a failed login takes as long
// whether or not the account exists.
var dummyHash = sync.OnceValue(func() string { return HashPassword(RandomToken(16)) })

func (m *Manager) Login(ctx context.Context, w http.ResponseWriter, username, password string) (*store.User, error) {
	u, err := m.store.UserByName(ctx, username)
	if errors.Is(err, store.ErrNotFound) {
		VerifyPassword(dummyHash(), password)
		return nil, ErrInvalidCredentials
	}
	if err != nil {
		return nil, err
	}
	if !VerifyPassword(u.PasswordHash, password) {
		return nil, ErrInvalidCredentials
	}

	token := RandomToken(32)
	expires := time.Now().Add(sessionTTL)
	if err := m.store.CreateSession(ctx, hashToken(token), u.ID, expires.UnixMilli()); err != nil {
		return nil, err
	}
	http.SetCookie(w, &http.Cookie{
		Name: CookieName, Value: token, Path: "/", Expires: expires,
		HttpOnly: true, Secure: m.secure, SameSite: http.SameSiteStrictMode,
	})
	return u, nil
}

func (m *Manager) Logout(ctx context.Context, w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(CookieName); err == nil {
		_ = m.store.DeleteSession(ctx, hashToken(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: CookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true})
}

func (m *Manager) userFromRequest(r *http.Request) (*store.User, error) {
	c, err := r.Cookie(CookieName)
	if err != nil {
		return nil, err
	}
	return m.store.SessionUser(r.Context(), hashToken(c.Value))
}

// APIKeyPrefix marks REST API keys so they are recognisable in configs and
// secret scanners.
const APIKeyPrefix = "acs_"

// NewAPIKey returns a fresh key, its display prefix and the hash to store.
func NewAPIKey() (key, prefix, hash string) {
	key = APIKeyPrefix + RandomToken(24)
	return key, key[:len(APIKeyPrefix)+6], hashToken(key)
}

func bearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if len(h) > 7 && strings.EqualFold(h[:7], "bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

type keyCtx struct{}

// Require rejects unauthenticated requests and cross-site mutations. A
// bearer API key carries no ambient credentials, so it skips the origin check.
func (m *Manager) Require(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if key := bearer(r); key != "" {
			u, err := m.store.APIKeyUser(r.Context(), hashToken(key))
			if err != nil {
				http.Error(w, `{"error":"invalid api key"}`, http.StatusUnauthorized)
				return
			}
			ctx := context.WithValue(context.WithValue(r.Context(), ctxKey{}, u), keyCtx{}, true)
			next.ServeHTTP(w, r.WithContext(ctx))
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !m.sameOrigin(r) {
			http.Error(w, `{"error":"cross-origin request rejected"}`, http.StatusForbidden)
			return
		}
		u, err := m.userFromRequest(r)
		if err != nil {
			http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), ctxKey{}, u)))
	})
}

// AsViewer returns ctx with the signed-in account demoted to a read-only
// one for this request.
func AsViewer(ctx context.Context) context.Context {
	u := UserFrom(ctx)
	if u == nil || !u.IsAdmin() {
		return ctx
	}
	v := *u
	v.Role = store.RoleViewer
	return context.WithValue(ctx, ctxKey{}, &v)
}

func UserFrom(ctx context.Context) *store.User {
	u, _ := ctx.Value(ctxKey{}).(*store.User)
	return u
}

// ViaAPIKey reports whether the request authenticated with an API key
// rather than a browser session.
func ViaAPIKey(ctx context.Context) bool {
	v, _ := ctx.Value(keyCtx{}).(bool)
	return v
}

// ChangePassword verifies the current password, stores the new one and
// signs the user out of every other session.
func (m *Manager) ChangePassword(ctx context.Context, r *http.Request, u *store.User, current, next string) error {
	full, err := m.store.UserByID(ctx, u.ID)
	if err != nil {
		return err
	}
	if !VerifyPassword(full.PasswordHash, current) {
		return ErrBadPassword
	}
	if err := m.store.SetPassword(ctx, u.ID, HashPassword(next)); err != nil {
		return err
	}
	keep := ""
	if c, err := r.Cookie(CookieName); err == nil {
		keep = hashToken(c.Value)
	}
	return m.store.DeleteSessionsExcept(ctx, u.ID, keep)
}

// ErrBadPassword is returned when the current password does not match.
var ErrBadPassword = errors.New("current password is incorrect")

func (m *Manager) sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return r.Header.Get("X-Requested-With") == "acserver"
	}
	host := strings.TrimPrefix(strings.TrimPrefix(origin, "https://"), "http://")
	if host == r.Host {
		return true
	}
	return MatchOrigin(m.origins, host)
}

// AllowedOrigins returns the configured extra origin patterns.
func (m *Manager) AllowedOrigins() []string {
	return m.origins
}

// MatchOrigin reports whether host matches one of the path.Match patterns.
func MatchOrigin(patterns []string, host string) bool {
	for _, p := range patterns {
		ok, err := path.Match(strings.ToLower(p), strings.ToLower(host))
		if err == nil && ok {
			return true
		}
	}
	return false
}
