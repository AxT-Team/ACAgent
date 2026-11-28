package api

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/AxT-Team/ACAgent/internal/server/config"
)

func TestClientIP(t *testing.T) {
	path := filepath.Join(t.TempDir(), "c.yaml")
	if err := os.WriteFile(path, []byte("trusted_proxies: [127.0.0.1, 10.0.0.0/8]\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := config.Load(path)
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{cfg: cfg}

	cases := []struct {
		name, remote string
		headers      map[string]string
		want         string
	}{
		{"direct caller cannot spoof", "198.51.100.9:5000", map[string]string{"X-Forwarded-For": "1.2.3.4", "CF-Connecting-IP": "1.2.3.4", "X-Real-IP": "1.2.3.4"}, "198.51.100.9"},
		{"proxy header", "127.0.0.1:5000", map[string]string{"X-Real-IP": "203.0.113.5"}, "203.0.113.5"},
		{"cdn header wins", "127.0.0.1:5000", map[string]string{"CF-Connecting-IP": "203.0.113.6", "X-Forwarded-For": "9.9.9.9"}, "203.0.113.6"},
		{"forged prefix is ignored", "127.0.0.1:5000", map[string]string{"X-Forwarded-For": "1.2.3.4, 203.0.113.5"}, "203.0.113.5"},
		{"proxy chain", "127.0.0.1:5000", map[string]string{"X-Forwarded-For": "1.2.3.4, 203.0.113.5, 10.0.0.2"}, "203.0.113.5"},
		{"garbage falls back", "127.0.0.1:5000", map[string]string{"X-Forwarded-For": "<script>"}, "127.0.0.1"},
		{"no header", "127.0.0.1:5000", nil, "127.0.0.1"},
	}
	for _, c := range cases {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.remote
		for k, v := range c.headers {
			r.Header.Set(k, v)
		}
		if got := s.ClientIP(r); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}

	r := httptest.NewRequest("GET", "/", nil)
	r.Host = "panel.example.com"
	r.RemoteAddr = "198.51.100.9:5000"
	r.Header.Set("X-Forwarded-Host", "evil.example.com")
	if got := s.requestHost(r); got != "panel.example.com" {
		t.Errorf("X-Forwarded-Host from an untrusted caller was used: %q", got)
	}
	r.RemoteAddr = "10.0.0.2:5000"
	if got := s.requestHost(r); got != "evil.example.com" {
		t.Errorf("X-Forwarded-Host from a trusted proxy was ignored: %q", got)
	}
}
