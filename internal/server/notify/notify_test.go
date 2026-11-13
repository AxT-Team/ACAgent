package notify

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

func TestRegistry(t *testing.T) {
	seen := map[string]bool{}
	for _, k := range Kinds() {
		if k.Type == "" || k.Label == "" || k.send == nil || len(k.Fields) == 0 {
			t.Fatalf("incomplete kind %+v", k)
		}
		if seen[k.Type] {
			t.Fatalf("duplicate kind %q", k.Type)
		}
		seen[k.Type] = true
		keys := map[string]bool{}
		for _, f := range k.Fields {
			if keys[f.Key] || !slices.Contains([]string{FieldText, FieldSecret, FieldNumber, FieldSelect, FieldTextarea}, f.Type) {
				t.Fatalf("%s: bad field %+v", k.Type, f)
			}
			keys[f.Key] = true
		}
	}
	if got := SecretKeys("telegram"); !slices.Equal(got, []string{"bot_token"}) {
		t.Errorf("telegram secrets: %v", got)
	}
	if got := SecretKeys("email"); !slices.Equal(got, []string{"password"}) {
		t.Errorf("email secrets: %v", got)
	}
}

func TestNormalize(t *testing.T) {
	cfg, err := Normalize("email", map[string]string{
		"host": " smtp.example.com ", "from": "a@example.com", "to": "b@example.com", "extra": "dropped",
	})
	if err != nil {
		t.Fatal(err)
	}
	if cfg["host"] != "smtp.example.com" || cfg["security"] != "starttls" || cfg["extra"] != "" {
		t.Fatalf("unexpected config %v", cfg)
	}
	bad := []struct {
		typ string
		cfg map[string]string
	}{
		{"email", map[string]string{"host": "h", "from": "a@b.c"}},
		{"email", map[string]string{"host": "h", "from": "a@b.c\r\nBcc: x@evil.com", "to": "b@c.d"}},
		{"email", map[string]string{"host": "h", "from": "a@b.c", "to": "b@c.d", "security": "ssl3"}},
		{"email", map[string]string{"host": "h", "from": "a@b.c", "to": "b@c.d", "port": "-1"}},
		{"telegram", map[string]string{"bot_token": "x", "chat_id": "1", "api_base": "file:///etc/passwd"}},
		{"webhook", map[string]string{"url": "javascript:alert(1)"}},
		{"webhook", map[string]string{"url": strings.Repeat("a", maxValueLen+1)}},
		{"nope", map[string]string{}},
	}
	for i, c := range bad {
		if _, err := Normalize(c.typ, c.cfg); err == nil {
			t.Errorf("case %d: expected error for %s %v", i, c.typ, c.cfg)
		}
	}
}

func TestWebhook(t *testing.T) {
	var got struct {
		sig  string
		body []byte
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.sig = r.Header.Get("X-ACAgent-Signature")
		got.body, _ = io.ReadAll(r.Body)
		if r.URL.Query().Get("fail") != "" {
			http.Error(w, "nope", http.StatusTeapot)
		}
	}))
	defer srv.Close()

	cfg := map[string]string{"url": srv.URL + "/hook?token=s3cret", "secret": "k"}
	if err := sendWebhook(context.Background(), cfg, "标题", "内容"); err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(got.body, &payload); err != nil || payload["title"] != "标题" || payload["body"] != "内容" {
		t.Fatalf("payload %s", got.body)
	}
	mac := hmac.New(sha256.New, []byte("k"))
	mac.Write(got.body)
	if got.sig != "sha256="+hex.EncodeToString(mac.Sum(nil)) {
		t.Fatalf("signature %q", got.sig)
	}

	cfg["url"] = srv.URL + "/hook?fail=1&token=s3cret"
	if err := sendWebhook(context.Background(), cfg, "t", "b"); err == nil || !strings.Contains(err.Error(), "418") {
		t.Fatalf("expected status error, got %v", err)
	}
	cfg["url"] = "http://127.0.0.1:1/hook?token=s3cret"
	err := sendWebhook(context.Background(), cfg, "t", "b")
	if err == nil || strings.Contains(err.Error(), "s3cret") {
		t.Fatalf("errors must not include the url: %v", err)
	}
}
