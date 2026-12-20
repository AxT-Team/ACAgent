package notify

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"time"
	"unicode/utf8"
)

// maxBotText keeps a message under the smallest platform limit (WeCom text
// messages are at most 2048 bytes).
const maxBotText = 2000

var wecomKind = Kind{
	Type:        "wecom",
	Label:       "企业微信",
	Description: "通过群机器人发送到企业微信群",
	Icon:        "chat",
	Fields: []Field{
		{
			Key: "url", Label: "Webhook 地址", Type: FieldSecret, Required: true, Full: true,
			Placeholder: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…",
			Hint:        "群聊右上角 → 添加群机器人，复制机器人的 Webhook 地址",
		},
	},
	send: sendWecom,
	check: func(cfg map[string]string) error {
		return checkHTTPURL("Webhook 地址", cfg["url"])
	},
}

var dingtalkKind = Kind{
	Type:        "dingtalk",
	Label:       "钉钉",
	Description: "通过自定义机器人发送到钉钉群",
	Icon:        "chat",
	Fields: []Field{
		{
			Key: "url", Label: "Webhook 地址", Type: FieldSecret, Required: true, Full: true,
			Placeholder: "https://oapi.dingtalk.com/robot/send?access_token=…",
			Hint:        "群设置 → 机器人 → 添加自定义机器人，复制 Webhook 地址",
		},
		{
			Key: "secret", Label: "加签密钥", Type: FieldSecret, Full: true, Placeholder: "SEC…",
			Hint: "机器人安全设置选“加签”时填写；选“自定义关键词”时，关键词需出现在告警内容里，例如“告警”",
		},
	},
	send: sendDingtalk,
	check: func(cfg map[string]string) error {
		return checkHTTPURL("Webhook 地址", cfg["url"])
	},
}

var feishuKind = Kind{
	Type:        "feishu",
	Label:       "飞书 / Lark",
	Description: "通过自定义机器人发送到飞书或 Lark 群",
	Icon:        "chat",
	Fields: []Field{
		{
			Key: "url", Label: "Webhook 地址", Type: FieldSecret, Required: true, Full: true,
			Placeholder: "https://open.feishu.cn/open-apis/bot/v2/hook/…",
			Hint:        "群设置 → 群机器人 → 添加自定义机器人，复制 Webhook 地址；Lark 为 open.larksuite.com",
		},
		{
			Key: "secret", Label: "签名校验密钥", Type: FieldSecret, Full: true,
			Hint: "机器人安全设置开启“签名校验”时填写",
		},
	},
	send: sendFeishu,
	check: func(cfg map[string]string) error {
		return checkHTTPURL("Webhook 地址", cfg["url"])
	},
}

func botText(title, body string) string {
	s := title + "\n" + body
	if len(s) <= maxBotText {
		return s
	}
	cut := maxBotText - len("…")
	for cut > 0 && !utf8.RuneStart(s[cut]) {
		cut--
	}
	return s[:cut] + "…"
}

func sendWecom(ctx context.Context, cfg map[string]string, title, body string) error {
	return postBot(ctx, "wecom", cfg["url"], map[string]any{
		"msgtype": "text",
		"text":    map[string]string{"content": botText(title, body)},
	})
}

func sendDingtalk(ctx context.Context, cfg map[string]string, title, body string) error {
	target := cfg["url"]
	if secret := cfg["secret"]; secret != "" {
		u, err := url.Parse(target)
		if err != nil {
			return errors.New("invalid dingtalk url")
		}
		ts := strconv.FormatInt(time.Now().UnixMilli(), 10)
		q := u.Query()
		q.Set("timestamp", ts)
		q.Set("sign", dingtalkSign(ts, secret))
		u.RawQuery = q.Encode()
		target = u.String()
	}
	return postBot(ctx, "dingtalk", target, map[string]any{
		"msgtype": "text",
		"text":    map[string]string{"content": botText(title, body)},
	})
}

// dingtalkSign is base64(HMAC-SHA256(key=secret, timestamp+"\n"+secret)).
func dingtalkSign(ts, secret string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(ts + "\n" + secret))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func sendFeishu(ctx context.Context, cfg map[string]string, title, body string) error {
	payload := map[string]any{
		"msg_type": "text",
		"content":  map[string]string{"text": botText(title, body)},
	}
	if secret := cfg["secret"]; secret != "" {
		ts := strconv.FormatInt(time.Now().Unix(), 10)
		payload["timestamp"] = ts
		payload["sign"] = feishuSign(ts, secret)
	}
	return postBot(ctx, "feishu", cfg["url"], payload)
}

// feishuSign is base64(HMAC-SHA256(key=timestamp+"\n"+secret, "")).
func feishuSign(ts, secret string) string {
	mac := hmac.New(sha256.New, []byte(ts+"\n"+secret))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// postBot posts a JSON message to a chat bot. These platforms answer 200
// with an error code in the body, e.g. {"errcode":310000,"errmsg":"..."} or
// {"code":19021,"msg":"..."}.
func postBot(ctx context.Context, name, target string, payload any) error {
	if target == "" || checkHTTPURL("url", target) != nil {
		return fmt.Errorf("%s webhook url is required", name)
	}
	data, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, bytes.NewReader(data))
	if err != nil {
		return fmt.Errorf("invalid %s webhook url", name)
	}
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	req.Header.Set("User-Agent", "ACAgent-Webhook/1")
	resp, err := webhookClient.Do(req)
	if err != nil {
		return safeError(name+" request failed", err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return fmt.Errorf("%s status %d: %s", name, resp.StatusCode, clip(bytes.TrimSpace(out)))
	}
	var r struct {
		ErrCode    *int   `json:"errcode"`
		ErrMsg     string `json:"errmsg"`
		Code       *int   `json:"code"`
		Msg        string `json:"msg"`
		StatusCode *int   `json:"StatusCode"`
	}
	if json.Unmarshal(out, &r) != nil {
		return nil
	}
	switch {
	case r.ErrCode != nil && *r.ErrCode != 0:
		return fmt.Errorf("%s error %d: %s", name, *r.ErrCode, r.ErrMsg)
	case r.Code != nil && *r.Code != 0:
		return fmt.Errorf("%s error %d: %s", name, *r.Code, r.Msg)
	case r.StatusCode != nil && *r.StatusCode != 0:
		return fmt.Errorf("%s error %d", name, *r.StatusCode)
	}
	return nil
}

func clip(b []byte) string {
	if len(b) > 200 {
		b = b[:200]
	}
	return string(bytes.ToValidUTF8(b, nil))
}
