package auth

import (
	"strings"
	"sync"
	"time"
)

// Throttle slows down password guessing, counting failures per client
// address and per account name. A few failures are free; after that every
// failure blocks further attempts for a delay that doubles each time, up to
// a cap. Accounts get more free attempts and a lower cap than addresses, so
// someone guessing from many addresses cannot lock the owner out for long.
type Throttle struct {
	mu   sync.Mutex
	ip   map[string]*attempts
	user map[string]*attempts
	now  func() time.Time
}

type attempts struct {
	failures int
	last     time.Time
	until    time.Time
}

type throttlePolicy struct {
	free     int
	maxDelay time.Duration
}

var (
	ipPolicy   = throttlePolicy{free: 5, maxDelay: 15 * time.Minute}
	userPolicy = throttlePolicy{free: 10, maxDelay: 5 * time.Minute}
)

const (
	throttleForget     = time.Hour // failures older than this are forgotten
	throttleMaxEntries = 10000
)

func NewThrottle() *Throttle {
	return &Throttle{ip: map[string]*attempts{}, user: map[string]*attempts{}, now: time.Now}
}

func userKey(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if len(name) > 64 {
		name = name[:64]
	}
	return name
}

// Wait returns how long the caller must wait before trying again; zero
// means the attempt may go ahead.
func (t *Throttle) Wait(ip, username string) time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	wait := time.Duration(0)
	for _, e := range []*attempts{t.ip[ip], t.user[userKey(username)]} {
		if e != nil && e.until.After(now) {
			wait = max(wait, e.until.Sub(now))
		}
	}
	return wait
}

// Fail records a failed attempt.
func (t *Throttle) Fail(ip, username string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	t.fail(t.ip, ip, ipPolicy, now)
	t.fail(t.user, userKey(username), userPolicy, now)
}

// Reset clears the failures after a successful sign-in.
func (t *Throttle) Reset(ip, username string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	delete(t.ip, ip)
	delete(t.user, userKey(username))
}

func (t *Throttle) fail(m map[string]*attempts, key string, p throttlePolicy, now time.Time) {
	e := m[key]
	if e == nil || now.Sub(e.last) > throttleForget {
		if len(m) >= throttleMaxEntries {
			prune(m, now)
		}
		e = &attempts{}
		m[key] = e
	}
	e.failures++
	e.last = now
	if extra := e.failures - p.free; extra > 0 {
		delay := p.maxDelay
		if extra <= 20 {
			delay = min(time.Second<<(extra-1), p.maxDelay)
		}
		e.until = now.Add(delay)
	}
}

// prune drops forgotten entries, then unblocked ones if the table is
// still full, so a flood of names cannot grow it without bound.
func prune(m map[string]*attempts, now time.Time) {
	for k, e := range m {
		if now.Sub(e.last) > throttleForget {
			delete(m, k)
		}
	}
	for k, e := range m {
		if len(m) < throttleMaxEntries {
			return
		}
		if !e.until.After(now) {
			delete(m, k)
		}
	}
}
