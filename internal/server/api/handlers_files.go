package api

import (
	"net/http"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/files"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

type fileTarget struct {
	files.Status
	AgentName string              `json:"agent_name"`
	Online    bool                `json:"online"`
	Features  store.AgentFeatures `json:"features"`
}

type fileWatchView struct {
	*store.FileWatch
	Targets []fileTarget `json:"targets"`
}

var fileRanges = map[string]time.Duration{
	"24h": 24 * time.Hour,
	"7d":  7 * 24 * time.Hour,
	"30d": 30 * 24 * time.Hour,
}

func (s *Server) listFileWatches(w http.ResponseWriter, r *http.Request) {
	agents, err := s.store.ListAgents(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	out := []fileWatchView{}
	for _, fw := range s.files.Watches() {
		v := fileWatchView{FileWatch: fw, Targets: []fileTarget{}}
		for _, a := range agents {
			if !files.Covers(fw, a.ID) {
				continue
			}
			st, _ := s.hub.State(a.ID)
			v.Targets = append(v.Targets, fileTarget{
				Status: s.files.Status(fw.ID, a.ID), AgentName: a.Name, Online: st.Online, Features: a.HostInfo.Features,
			})
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) saveFileWatch(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	fw := &store.FileWatch{Enabled: true}
	if id != 0 {
		existing, err := s.store.GetFileWatch(r.Context(), id)
		if err != nil {
			s.internalError(w, err)
			return
		}
		fw = existing
	}
	if !readJSON(w, r, fw) {
		return
	}
	fw.ID = id
	if err := files.Validate(fw); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	for _, agentID := range fw.Agents {
		if _, err := s.store.GetAgent(r.Context(), agentID); err != nil {
			writeError(w, http.StatusBadRequest, "host not found: "+agentID)
			return
		}
	}
	if err := s.store.SaveFileWatch(r.Context(), fw); err != nil {
		s.internalError(w, err)
		return
	}
	if err := s.files.Reload(r.Context()); err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, fw)
}

func (s *Server) deleteFileWatch(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.store.DeleteFileWatch(r.Context(), id); err != nil {
		s.internalError(w, err)
		return
	}
	_ = s.files.Reload(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) fileResults(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	since, ok := fileRanges[r.URL.Query().Get("range")]
	if !ok {
		since = fileRanges["24h"]
	}
	results, err := s.store.FileResults(r.Context(), id, r.URL.Query().Get("agent"), since, 10000)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, results)
}
