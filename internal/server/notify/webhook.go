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
	},
	send: sendWebhook,
	check: func(cfg map[string]string) error {
		return checkHTTPURL("地址", cfg["url"])
	},
}

var webhookClient = &http.Client{
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= maxWebhookRedirects {
			return errors.New("too many redirects")
		}
		return nil
	},
}

// sendWebhook posts {"title", "body", "time", "source"} as JSON.
func sendWebhook(ctx context.Context, cfg map[string]string, title, body string) error {
	if err := checkHTTPURL("url", cfg["url"]); err != nil || cfg["url"] == "" {
		return errors.New("webhook url is required")
	}
	payload, _ := json.Marshal(map[string]any{
		"title":  title,
		"body":   body,
		"time":   time.Now().UnixMilli(),
		"source": "acagent",
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg["url"], bytes.NewReader(payload))
	if err != nil {
		return errors.New("invalid webhook url")
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "ACAgent-Webhook/1")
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
