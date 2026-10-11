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

// telegram config: bot_token, chat_id, api_base (optional, for a proxy).
type telegram struct{}

func (telegram) Send(ctx context.Context, cfg map[string]string, title, body string) error {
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
		return err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		// The URL contains the bot token; never surface it in errors.
		return errors.New("telegram request failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("telegram status %d: %s", resp.StatusCode, data)
	}
	return nil
}
