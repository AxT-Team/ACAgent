package store

import (
	"context"

	"github.com/AxT-Team/ACAgent/internal/server/i18n"
)

const notifyLangKey = "notify_lang"

// NotifyLang is the language of alert notifications, Chinese by default.
func (s *Store) NotifyLang(ctx context.Context) string {
	v, _ := s.Setting(ctx, notifyLangKey)
	return i18n.Normalize(string(v))
}

func (s *Store) SetNotifyLang(ctx context.Context, lang string) error {
	return s.SetSetting(ctx, notifyLangKey, []byte(i18n.Normalize(lang)))
}
