package api

import (
	"net/http"
	"runtime"

	"github.com/AxT-Team/ACAgent/internal/server/i18n"
)

// about describes the running server for the settings page.
func (s *Server) about(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"version":     s.Version,
		"go_version":  runtime.Version(),
		"os":          runtime.GOOS,
		"arch":        runtime.GOARCH,
		"started_at":  s.started.UnixMilli(),
		"notify_lang": s.store.NotifyLang(r.Context()),
	})
}

// setNotifyLang sets the language of alert and test notifications.
func (s *Server) setNotifyLang(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Lang string `json:"lang"`
	}
	if !readJSON(w, r, &req) {
		return
	}
	if req.Lang != i18n.ZH && req.Lang != i18n.EN {
		writeError(w, http.StatusBadRequest, "不支持的语言")
		return
	}
	if err := s.store.SetNotifyLang(r.Context(), req.Lang); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
