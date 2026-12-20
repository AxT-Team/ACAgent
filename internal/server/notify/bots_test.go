package notify

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

type captured struct {
	query  string
	header http.Header
	body   map[string]any
	raw    string
}

func botServer(t *testing.T, reply string) (*httptest.Server, *captured) {
	t.Helper()
	got := &captured{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.query = r.URL.RawQuery
		got.header = r.Header.Clone()
		b, _ := io.ReadAll(r.Body)
		got.raw = string(b)
		got.body = nil
		_ = json.Unmarshal(b, &got.body)
		_, _ = io.WriteString(w, reply)
	}))
	t.Cleanup(srv.Close)
	return srv, got
}

func TestWecom(t *testing.T) {
	srv, got := botServer(t, `{"errcode":0,"errmsg":"ok"}`)
	if err := sendWecom(context.Background(), map[string]string{"url": srv.URL + "?key=k"}, "标题", "内容"); err != nil {
		t.Fatal(err)
	}
	text, _ := got.body["text"].(map[string]any)
	if got.body["msgtype"] != "text" || text["content"] != "标题\n内容" {
		t.Fatalf("payload %s", got.raw)
	}

	srv, _ = botServer(t, `{"errcode":93000,"errmsg":"invalid webhook url"}`)
	if err := sendWecom(context.Background(), map[string]string{"url": srv.URL}, "t", "b"); err == nil || !strings.Contains(err.Error(), "93000") {
		t.Fatalf("expected platform error, got %v", err)
	}
	if err := sendWecom(context.Background(), map[string]string{"url": "http://127.0.0.1:1/?key=s3cret"}, "t", "b"); err == nil || strings.Contains(err.Error(), "s3cret") {
		t.Fatalf("errors must not include the url: %v", err)
	}
}

func TestDingtalk(t *testing.T) {
	srv, got := botServer(t, `{"errcode":0,"errmsg":"ok"}`)
	cfg := map[string]string{"url": srv.URL + "/robot/send?access_token=tok", "secret": "SECabc"}
	if err := sendDingtalk(context.Background(), cfg, "告警", strings.Repeat("长", 2000)); err != nil {
		t.Fatal(err)
	}
	q, _ := url.ParseQuery(got.query)
	if q.Get("access_token") != "tok" || q.Get("timestamp") == "" {
		t.Fatalf("query %s", got.query)
	}
	mac := hmac.New(sha256.New, []byte("SECabc"))
	mac.Write([]byte(q.Get("timestamp") + "\nSECabc"))
	if q.Get("sign") != base64.StdEncoding.EncodeToString(mac.Sum(nil)) {
		t.Fatalf("sign %s", q.Get("sign"))
	}
	text, _ := got.body["text"].(map[string]any)
	content, _ := text["content"].(string)
	if !strings.HasPrefix(content, "告警\n") || len(content) > maxBotText {
		t.Fatalf("content %d bytes", len(content))
	}

	srv, _ = botServer(t, `{"errcode":310000,"errmsg":"keywords not in content"}`)
	if err := sendDingtalk(context.Background(), map[string]string{"url": srv.URL}, "t", "b"); err == nil || !strings.Contains(err.Error(), "310000") {
		t.Fatalf("expected platform error, got %v", err)
	}
}

func TestFeishu(t *testing.T) {
	srv, got := botServer(t, `{"code":0,"msg":"success"}`)
	if err := sendFeishu(context.Background(), map[string]string{"url": srv.URL, "secret": "s"}, "标题", "内容"); err != nil {
		t.Fatal(err)
	}
	ts, _ := got.body["timestamp"].(string)
	mac := hmac.New(sha256.New, []byte(ts+"\ns"))
	if ts == "" || got.body["sign"] != base64.StdEncoding.EncodeToString(mac.Sum(nil)) || got.body["msg_type"] != "text" {
		t.Fatalf("payload %s", got.raw)
	}

	srv, _ = botServer(t, `{"code":19021,"msg":"sign match fail"}`)
	if err := sendFeishu(context.Background(), map[string]string{"url": srv.URL}, "t", "b"); err == nil || !strings.Contains(err.Error(), "19021") {
		t.Fatalf("expected platform error, got %v", err)
	}
}

func TestWebhookTemplateAndHeaders(t *testing.T) {
	srv, got := botServer(t, "")
	cfg, err := Normalize("webhook", map[string]string{
		"url":      srv.URL,
		"headers":  "Authorization: Bearer abc\nX-Env: prod\n",
		"template": `{"msgtype":"text","text":{"content":"{{title}}\n{{body}}"},"at":{{time}}}`,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := sendWebhook(context.Background(), cfg, `磁盘 "/" 告警`, "第一行\n第二行"); err != nil {
		t.Fatal(err)
	}
	text, _ := got.body["text"].(map[string]any)
	if text["content"] != "磁盘 \"/\" 告警\n第一行\n第二行" || got.body["at"] == nil {
		t.Fatalf("payload %s", got.raw)
	}
	if got.header.Get("Authorization") != "Bearer abc" || got.header.Get("X-Env") != "prod" || got.header.Get("Content-Type") != "application/json" {
		t.Fatalf("headers %v", got.header)
	}

	// another content type allows a non-JSON body
	if _, err := Normalize("webhook", map[string]string{"url": srv.URL, "headers": "Content-Type: text/plain", "template": "{{text}}"}); err != nil {
		t.Fatal(err)
	}
	bad := []map[string]string{
		{"url": srv.URL, "template": "{{text}}"},
		{"url": srv.URL, "headers": "no colon"},
		{"url": srv.URL, "headers": "Host: evil"},
		{"url": srv.URL, "headers": "Bad Name: x"},
		{"url": srv.URL, "headers": strings.Repeat("X-A: 1\n", 17)},
	}
	for _, c := range bad {
		if _, err := Normalize("webhook", c); err == nil {
			t.Errorf("accepted %v", c)
		}
	}
	if keys := SecretKeys("webhook"); !strings.Contains(strings.Join(keys, ","), "headers") {
		t.Errorf("headers must be masked: %v", keys)
	}
}
