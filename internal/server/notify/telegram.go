package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"strings"
)

var telegramKind = Kind{
	Type:        "telegram",
	Label:       "Telegram",
	Description: "通过 Bot 发送到个人或群组",
	Icon:        "telegram",
	Summary:     "chat_id",
	Fields: []Field{
		{Key: "bot_token", Label: "Bot Token", Type: FieldSecret, Required: true, Placeholder: "123456:ABC-DEF…"},
		{Key: "chat_id", Label: "Chat ID", Type: FieldText, Required: true, Placeholder: "-1001234567890"},
		{
			Key: "api_base", Label: "API 地址", Type: FieldText, Full: true,
			Hint:        "可选，默认 https://api.telegram.org；服务器无法直连时可填反代地址",
			Placeholder: "https://api.telegram.org",
		},
	},
	send: sendTelegram,
	check: func(cfg map[string]string) error {
		return checkHTTPURL("API 地址", cfg["api_base"])
	},
}

func sendTelegram(ctx context.Context, cfg map[string]string, title, body string) error {
	token, chatID := cfg["bot_token"], cfg["chat_id"]
	if token == "" || chatID == "" {
		return errors.New("bot_token and chat_id are required")
	}
	base := strings.TrimRight(cfg["api_base"], "/")
	if base == "" {
		base = "https://api.telegram.org"
	}

	payload, _ := json.Marshal(map[string]any{
		"chat_id":                  chatID,
		"text":                     "<b>" + html.EscapeString(title) + "</b>\n" + html.EscapeString(body),
		"parse_mode":               "HTML",
		"disable_web_page_preview": true,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/bot"+token+"/sendMessage", bytes.NewReader(payload))
	if err != nil {
		return errors.New("invalid telegram api address")
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		// The URL contains the bot token; never surface it in errors.
		return safeError("telegram request failed", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("telegram status %d: %s", resp.StatusCode, data)
	}
	return nil
}
