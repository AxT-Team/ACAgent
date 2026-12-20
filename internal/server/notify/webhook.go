package notify

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const maxWebhookRedirects = 3

var webhookKind = Kind{
	Type:        "webhook",
	Label:       "Webhook",
	Description: "以 JSON 推送到任意 HTTP 地址，对接自建机器人或其他系统",
	Icon:        "webhook",
	Summary:     "url",
	Fields: []Field{
		{
			Key: "url", Label: "地址", Type: FieldText, Required: true, Full: true,
			Placeholder: "https://example.com/hooks/acagent",
		},
		{
			Key: "secret", Label: "签名密钥", Type: FieldSecret, Full: true,
			Hint: "可选。设置后请求头带 X-ACAgent-Signature: sha256=<HMAC-SHA256(请求体)>，接收方可据此校验来源",
		},
		{
			Key: "headers", Label: "请求头", Type: FieldTextarea, Full: true, Secret: true,
			Placeholder: "Authorization: Bearer …",
			Hint:        "可选，每行一个“名称: 值”，最多 16 个；保存后隐藏显示",
		},
		{
			Key: "template", Label: "请求体模板", Type: FieldTextarea, Full: true,
			Placeholder: `{"msgtype":"text","text":{"content":"{{title}}\n{{body}}"}}`,
			Hint:        "可选，留空发送默认 JSON。可用变量 {{title}} {{body}} {{text}}（标题和内容）{{time}}（毫秒时间戳）{{time_iso}}，变量值已按 JSON 字符串转义，写在引号内即可；未自定义 Content-Type 时结果必须是合法 JSON",
		},
	},
	send:  sendWebhook,
	check: checkWebhook,
}

const maxWebhookHeaders = 16

var headerName = regexp.MustCompile("^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$")

func checkWebhook(cfg map[string]string) error {
	if err := checkHTTPURL("地址", cfg["url"]); err != nil {
		return err
	}
	h, err := parseHeaders(cfg["headers"])
	if err != nil {
		return err
	}
	if tpl := cfg["template"]; tpl != "" && h.Get("Content-Type") == "" {
		if !json.Valid([]byte(renderTemplate(tpl, "标题", "内容\n\"引号\"", time.Now()))) {
			return errors.New("请求体模板不是合法的 JSON；发送其他格式时请在请求头里设置 Content-Type")
		}
	}
	return nil
}

// parseHeaders reads "Name: value" lines.
func parseHeaders(text string) (http.Header, error) {
	h := http.Header{}
	n := 0
	for line := range strings.Lines(text) {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		name, value, ok := strings.Cut(line, ":")
		name, value = strings.TrimSpace(name), strings.TrimSpace(value)
		if !ok || !headerName.MatchString(name) || strings.ContainsFunc(value, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
			return nil, fmt.Errorf("请求头格式不正确：%s", clip([]byte(name)))
		}
		switch http.CanonicalHeaderKey(name) {
		case "Host", "Content-Length", "Transfer-Encoding", "Connection", "X-Acagent-Signature":
			return nil, fmt.Errorf("请求头 %s 不能自定义", name)
		}
		h.Add(name, value)
		if n++; n > maxWebhookHeaders {
			return nil, fmt.Errorf("请求头最多 %d 个", maxWebhookHeaders)
		}
	}
	return h, nil
}

// renderTemplate fills the variables of a body template. Text values are
// JSON string escaped, so they can go inside quotes in a JSON template.
func renderTemplate(tpl, title, body string, now time.Time) string {
	esc := func(s string) string {
		b, _ := json.Marshal(s)
		return string(b[1 : len(b)-1])
	}
	return strings.NewReplacer(
		"{{title}}", esc(title),
		"{{body}}", esc(body),
		"{{text}}", esc(title+"\n"+body),
		"{{time}}", strconv.FormatInt(now.UnixMilli(), 10),
		"{{time_iso}}", now.Format(time.RFC3339),
		"{{source}}", "acagent",
	).Replace(tpl)
}

var webhookClient = &http.Client{
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= maxWebhookRedirects {
			return errors.New("too many redirects")
		}
		return nil
	},
}

// sendWebhook posts {"title", "body", "time", "source"} as JSON, or the
// rendered body template, with the custom headers.
func sendWebhook(ctx context.Context, cfg map[string]string, title, body string) error {
	if err := checkHTTPURL("url", cfg["url"]); err != nil || cfg["url"] == "" {
		return errors.New("webhook url is required")
	}
	headers, err := parseHeaders(cfg["headers"])
	if err != nil {
		return err
	}
	now := time.Now()
	payload, _ := json.Marshal(map[string]any{
		"title":  title,
		"body":   body,
		"time":   now.UnixMilli(),
		"source": "acagent",
	})
	if tpl := cfg["template"]; tpl != "" {
		payload = []byte(renderTemplate(tpl, title, body, now))
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg["url"], bytes.NewReader(payload))
	if err != nil {
		return errors.New("invalid webhook url")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "ACAgent-Webhook/1")
	for k, v := range headers {
		req.Header[k] = v
	}
	if secret := cfg["secret"]; secret != "" {
		mac := hmac.New(sha256.New, []byte(secret))
		mac.Write(payload)
		req.Header.Set("X-ACAgent-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	}

	resp, err := webhookClient.Do(req)
	if err != nil {
		return safeError("webhook request failed", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("webhook status %d: %s", resp.StatusCode, bytes.TrimSpace(data))
	}
	return nil
}
