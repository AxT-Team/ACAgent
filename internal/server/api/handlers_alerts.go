package api

import (
	"net/http"
	"slices"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/server/alert"
	"github.com/AxT-Team/ACAgent/internal/server/notify"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const secretMask = "********"

var secretKeys = []string{"bot_token", "password"}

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

func (s *Server) listChannels(w http.ResponseWriter, r *http.Request) {
	channels, err := s.store.ListChannels(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := []*store.Channel{}
	for _, c := range channels {
		out = append(out, maskChannel(c))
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
	if strings.TrimSpace(ch.Name) == "" || !notify.Supported(ch.Type) {
		writeError(w, http.StatusBadRequest, "name and a supported type (telegram, email) are required")
		return
	}
	if ch.Config == nil {
		ch.Config = map[string]string{}
	}
	// Keep stored secrets when the client sends back the mask.
	if id != 0 {
		existing, err := s.store.GetChannel(r.Context(), id)
		if err != nil {
			s.internalError(w, err)
			return
		}
		for _, k := range secretKeys {
			if ch.Config[k] == secretMask {
				ch.Config[k] = existing.Config[k]
			}
		}
	}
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
	if err := s.notifier.Send(r.Context(), ch, "ACAgent 测试通知", "如果你看到这条消息，说明通知渠道配置正确。"); err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func maskChannel(c *store.Channel) *store.Channel {
	out := *c
	out.Config = map[string]string{}
	for k, v := range c.Config {
		if slices.Contains(secretKeys, k) && v != "" {
			v = secretMask
		}
		out.Config[k] = v
	}
	return &out
}
