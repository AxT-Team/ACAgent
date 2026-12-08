package api

import (
	"net/http"
	"runtime"
)

// about describes the running server for the settings page.
func (s *Server) about(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"version":    s.Version,
		"go_version": runtime.Version(),
		"os":         runtime.GOOS,
		"arch":       runtime.GOARCH,
		"started_at": s.started.UnixMilli(),
	})
}
