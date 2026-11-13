package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"

	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

// Preferences are opaque JSON documents owned by the frontend (dashboard
// layout and the like); the server only checks they are well-formed.
const maxPrefSize = 64 << 10

var prefKey = regexp.MustCompile(`^[a-z][a-z0-9_.-]{0,63}$`)

func (s *Server) getPref(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if !prefKey.MatchString(key) {
		writeError(w, http.StatusBadRequest, "invalid key")
		return
	}
	v, err := s.store.Pref(r.Context(), auth.UserFrom(r.Context()).ID, key)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, http.StatusOK, nil)
		return
	}
	if err != nil {
		s.internalError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(v)
}

func (s *Server) putPref(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if !prefKey.MatchString(key) {
		writeError(w, http.StatusBadRequest, "invalid key")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxPrefSize))
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "preference too large")
		return
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 || body[0] != '{' || !json.Valid(body) {
		writeError(w, http.StatusBadRequest, "preference must be a JSON object")
		return
	}
	if err := s.store.SetPref(r.Context(), auth.UserFrom(r.Context()).ID, key, body); err != nil {
		s.internalError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(body)
}
