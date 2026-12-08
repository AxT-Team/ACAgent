package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/config"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

// retentionJSON is a retention in hours.
type retentionJSON struct {
	Raw     int64 `json:"raw"`
	Minute  int64 `json:"minute"`
	Results int64 `json:"results"`
	Files   int64 `json:"files"`
	Events  int64 `json:"events"`
}

func retentionHours(r store.Retention) retentionJSON {
	return retentionJSON{
		Raw: int64(r.Raw / time.Hour), Minute: int64(r.Minute / time.Hour), Results: int64(r.Results / time.Hour),
		Files: int64(r.Files / time.Hour), Events: int64(r.Events / time.Hour),
	}
}

// Retention limits in hours. Raw metrics are capped at a week because
// they are the bulk of the database.
var retentionLimits = struct{ min, max retentionJSON }{
	min: retentionJSON{Raw: 1, Minute: 24, Results: 24, Files: 24, Events: 24},
	max: retentionJSON{Raw: 7 * 24, Minute: 366 * 24, Results: 732 * 24, Files: 366 * 24, Events: 732 * 24},
}

// ConfigRetention is the retention from the configuration file.
func ConfigRetention(cfg *config.Config) store.Retention {
	c := cfg.Retention
	r := store.Retention{Raw: c.Raw, Minute: c.Minute, Results: c.Results, Files: c.Files, Events: c.Events}
	if r.Raw <= 0 {
		r.Raw = 24 * time.Hour
	}
	if r.Minute <= 0 {
		r.Minute = 14 * 24 * time.Hour
	}
	if r.Results <= 0 {
		r.Results = 90 * 24 * time.Hour
	}
	if r.Files <= 0 {
		r.Files = 30 * 24 * time.Hour
	}
	if r.Events <= 0 {
		r.Events = 180 * 24 * time.Hour
	}
	return r
}

// database reports the size of the database and the retention in force.
func (s *Server) database(w http.ResponseWriter, r *http.Request) {
	stats, err := s.store.DBStats(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	_, custom, err := s.store.RetentionOverride(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"stats":            stats,
		"retention":        retentionHours(s.store.EffectiveRetention(r.Context(), ConfigRetention(s.cfg))),
		"retention_config": retentionHours(ConfigRetention(s.cfg)),
		"retention_custom": custom,
	})
}

func (s *Server) setRetention(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	var req retentionJSON
	if !readJSON(w, r, &req) {
		return
	}
	lo, hi := retentionLimits.min, retentionLimits.max
	for _, f := range []struct {
		name      string
		v, lo, hi int64
	}{
		{"原始指标", req.Raw, lo.Raw, hi.Raw},
		{"分钟指标", req.Minute, lo.Minute, hi.Minute},
		{"监控结果", req.Results, lo.Results, hi.Results},
		{"文件结果", req.Files, lo.Files, hi.Files},
		{"事件记录", req.Events, lo.Events, hi.Events},
	} {
		if f.v < f.lo || f.v > f.hi {
			writeError(w, http.StatusBadRequest, f.name+"的保留时长超出允许范围")
			return
		}
	}
	ret := store.Retention{
		Raw: time.Duration(req.Raw) * time.Hour, Minute: time.Duration(req.Minute) * time.Hour,
		Results: time.Duration(req.Results) * time.Hour, Files: time.Duration(req.Files) * time.Hour,
		Events: time.Duration(req.Events) * time.Hour,
	}
	if err := s.store.SetRetentionOverride(r.Context(), ret); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) resetRetention(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	if err := s.store.ClearRetentionOverride(r.Context()); err != nil {
		s.internalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// pruneDatabase deletes what is older than the retention now instead of
// at the next hourly run.
func (s *Server) pruneDatabase(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	deleted, err := s.store.Prune(r.Context(), s.store.EffectiveRetention(r.Context(), ConfigRetention(s.cfg)))
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"deleted": deleted})
}

func (s *Server) compactDatabase(w http.ResponseWriter, r *http.Request) {
	if !sessionOnly(w, r) {
		return
	}
	before, err := s.store.DBStats(r.Context())
	if err != nil {
		s.internalError(w, err)
		return
	}
	// a closed browser tab must not abort the rewrite half way
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 30*time.Minute)
	defer cancel()
	if err := s.store.Compact(ctx); err != nil {
		if errors.Is(err, store.ErrBusy) {
			writeError(w, http.StatusConflict, "数据库正在压缩")
			return
		}
		s.internalError(w, err)
		return
	}
	after, err := s.store.DBStats(ctx)
	if err != nil {
		s.internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"before": before.Size, "after": after.Size})
}
