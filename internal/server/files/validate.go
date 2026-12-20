package files

import (
	"errors"
	"slices"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/filescan"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const (
	defaultIntervalS = 300
	defaultTimeoutS  = 30
	maxNameLen       = 64
	maxAgents        = 500
)

// Validate normalizes a watch before it is saved and checks it with the
// same rules the agent applies.
func Validate(w *store.FileWatch) error {
	w.Name = strings.TrimSpace(w.Name)
	if w.Name == "" || len([]rune(w.Name)) > maxNameLen {
		return errors.New("名称为 1–64 个字符")
	}
	w.Path = strings.TrimSpace(w.Path)
	if w.IntervalS == 0 {
		w.IntervalS = defaultIntervalS
	}
	if w.TimeoutS == 0 {
		w.TimeoutS = defaultTimeoutS
	}
	if len(w.Agents) > maxAgents {
		return errors.New("too many hosts")
	}
	w.Agents = compact(w.Agents)
	w.Patterns = compact(w.Patterns)
	w.Exclude = compact(w.Exclude)
	return filescan.Validate(ToTask(w))
}

func compact(list []string) []string {
	out := []string{}
	for _, s := range list {
		s = strings.TrimSpace(s)
		if s != "" && !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	return out
}

// Forget drops the state of a deleted host.
func (s *Service) Forget(agentID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k := range s.status {
		if k.agent == agentID {
			delete(s.status, k)
		}
	}
}
