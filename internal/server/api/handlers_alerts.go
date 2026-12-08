package api

import (
	"math"
	"net/http"
	"slices"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/server/alert"
	"github.com/AxT-Team/ACAgent/internal/server/i18n"
	"github.com/AxT-Team/ACAgent/internal/server/notify"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const secretMask = "********"

func (s *Server) listRules(w http.ResponseWriter, r *http.Request) {
	rules, err := s.store.ListAlertRules(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	if rules == nil {
		rules = []*store.AlertRule{}
	}
	writeJSON(w, http.StatusOK, rules)
}

func (s *Server) saveRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	rule := &store.AlertRule{Enabled: true, DurationS: 60}
	if !readJSON(w, r, rule) {
		return
	}
	rule.ID = id
	if strings.TrimSpace(rule.Name) == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	if !slices.Contains(alert.Kinds, rule.Kind) {
		writeError(w, http.StatusBadRequest, "unsupported rule kind")
		return
	}
	if rule.DurationS < 0 {
		rule.DurationS = 0
	}
	if rule.Threshold < 0 || math.IsNaN(rule.Threshold) || math.IsInf(rule.Threshold, 0) {
		writeError(w, http.StatusBadRequest, "阈值不能为负数")
		return
	}
	if err := s.store.SaveAlertRule(r.Context(), rule); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rule)
}

func (s *Server) deleteRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.store.DeleteAlertRule(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listEvents(w http.ResponseWriter, r *http.Request) {
	events, err := s.store.RecentEvents(r.Context(), 200)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, events)
}

// channelTypes describes every channel type and its settings; the web UI
// renders the channel form from it.
func (s *Server) channelTypes(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, notify.Kinds())
}

func (s *Server) listChannels(w http.ResponseWriter, r *http.Request) {
	channels, err := s.store.ListChannels(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := []*store.Channel{}
	for _, c := range channels {
		m := maskChannel(c)
		if !isAdmin(r) {
			// recipients and server addresses are only for administrators
			m.Config = map[string]string{}
		}
		out = append(out, m)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) saveChannel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	ch := &store.Channel{Enabled: true}
	if !readJSON(w, r, ch) {
		return
	}
	ch.ID = id
	ch.Name = strings.TrimSpace(ch.Name)
	if ch.Name == "" || len([]rune(ch.Name)) > 64 {
		writeError(w, http.StatusBadRequest, "名称为 1–64 个字符")
		return
	}
	if !notify.Supported(ch.Type) {
		writeError(w, http.StatusBadRequest, "不支持的渠道类型")
		return
	}
	if ch.Config == nil {
		ch.Config = map[string]string{}
	}
	if id != 0 {
		existing, err := s.store.GetChannel(r.Context(), id)
		if err != nil {
			s.internalError(w, err)
			return
		}
		if existing.Type != ch.Type {
			writeError(w, http.StatusBadRequest, "渠道类型不能修改")
			return
		}
		// keep stored secrets when the client sends back the mask
		for _, k := range notify.SecretKeys(ch.Type) {
			if ch.Config[k] == secretMask {
				ch.Config[k] = existing.Config[k]
			}
		}
	}
	cfg, err := notify.Normalize(ch.Type, ch.Config)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ch.Config = cfg
	if err := s.store.SaveChannel(r.Context(), ch); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, maskChannel(ch))
}

func (s *Server) deleteChannel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.store.DeleteChannel(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) testChannel(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	ch, err := s.store.GetChannel(r.Context(), id)
	if err != nil {
		s.internalError(w, err)
		return
	}
	lang := s.store.NotifyLang(r.Context())
	if err := s.notifier.Send(r.Context(), ch, i18n.T(lang, "ACAgent 测试通知"), i18n.T(lang, "如果你看到这条消息，说明通知渠道配置正确。")); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func maskChannel(c *store.Channel) *store.Channel {
	out := *c
	out.Config = map[string]string{}
	secrets := notify.SecretKeys(c.Type)
	for k, v := range c.Config {
		if slices.Contains(secrets, k) && v != "" {
			v = secretMask
		}
		out.Config[k] = v
	}
	return &out
}
