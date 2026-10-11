// Package alert evaluates alert rules and turns state changes into
// notifications.
package alert

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const evalInterval = 10 * time.Second

var Kinds = []string{"offline", "cpu", "mem", "disk", "load", "monitor_down", "cert_expiry"}

type key struct {
	ruleID int64
	target string
}

type state struct {
	pendingSince time.Time
	eventID      int64
}

type Engine struct {
	store        *store.Store
	hub          *hub.Hub
	monitors     *monitor.Service
	offlineAfter time.Duration
	log          *slog.Logger
	states       map[key]*state
}

func New(st *store.Store, h *hub.Hub, m *monitor.Service, offlineAfter time.Duration, log *slog.Logger) *Engine {
	return &Engine{store: st, hub: h, monitors: m, offlineAfter: offlineAfter, log: log, states: map[key]*state{}}
}

func (e *Engine) Run(ctx context.Context) {
	firing, err := e.store.FiringEvents(ctx)
	if err != nil {
		e.log.Error("restore alert state", "err", err)
	}
	for _, ev := range firing {
		e.states[key{ev.RuleID, ev.Target}] = &state{eventID: ev.ID}
	}

	// Give agents time to reconnect after a server restart.
	select {
	case <-ctx.Done():
		return
	case <-time.After(e.offlineAfter):
	}

	ticker := time.NewTicker(evalInterval)
	defer ticker.Stop()
	for {
		e.evaluate(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

type check struct {
	target string
	name   string
	breach bool
	value  float64
	msg    string
}

func (e *Engine) evaluate(ctx context.Context) {
	rules, err := e.store.ListAlertRules(ctx)
	if err != nil {
		return
	}
	agents, err := e.store.ListAgents(ctx)
	if err != nil {
		return
	}
	monitors, err := e.store.ListMonitors(ctx)
	if err != nil {
		return
	}
	statuses := e.monitors.Statuses()

	seen := map[key]bool{}
	for _, rule := range rules {
		if !rule.Enabled {
			continue
		}
		var checks []check
		switch rule.Kind {
		case "monitor_down", "cert_expiry":
			checks = e.monitorChecks(rule, monitors, statuses)
		default:
			checks = e.agentChecks(rule, agents)
		}
		for _, c := range checks {
			k := key{rule.ID, c.target}
			seen[k] = true
			e.transition(ctx, rule, k, c)
		}
	}

	// Resolve alerts whose rule or target disappeared.
	for k, st := range e.states {
		if !seen[k] && st.eventID != 0 {
			_ = e.store.ResolveAlertEvent(ctx, st.eventID, time.Now().UnixMilli())
			delete(e.states, k)
		} else if !seen[k] {
			delete(e.states, k)
		}
	}
}

func (e *Engine) agentChecks(rule *store.AlertRule, agents []*store.Agent) []check {
	var out []check
	now := time.Now()
	for _, a := range agents {
		if rule.Target != "" && rule.Target != a.ID {
			continue
		}
		st, _ := e.hub.State(a.ID)
		c := check{target: a.ID, name: a.Name}
		online := st.Online && now.Sub(time.UnixMilli(st.LastSeen)) < e.offlineAfter

		if rule.Kind == "offline" {
			c.breach = !online
			c.msg = fmt.Sprintf("主机 %s 离线", a.Name)
			out = append(out, c)
			continue
		}
		if !online || st.Latest == nil {
			continue
		}
		l := st.Latest
		switch rule.Kind {
		case "cpu":
			c.value = float64(l.CPU)
			c.msg = fmt.Sprintf("主机 %s CPU 使用率 %.1f%% 超过 %.0f%%", a.Name, c.value, rule.Threshold)
		case "mem":
			c.value = percent(l.MemUsed, a.HostInfo.MemTotal)
			c.msg = fmt.Sprintf("主机 %s 内存使用率 %.1f%% 超过 %.0f%%", a.Name, c.value, rule.Threshold)
		case "disk":
			c.value = percent(l.DiskUsed, a.HostInfo.DiskTotal)
			c.msg = fmt.Sprintf("主机 %s 磁盘使用率 %.1f%% 超过 %.0f%%", a.Name, c.value, rule.Threshold)
		case "load":
			c.value = float64(l.Load1)
			c.msg = fmt.Sprintf("主机 %s load1 %.2f 超过 %.2f", a.Name, c.value, rule.Threshold)
		default:
			continue
		}
		c.breach = c.value > rule.Threshold
		out = append(out, c)
	}
	return out
}

func (e *Engine) monitorChecks(rule *store.AlertRule, monitors []*store.Monitor, statuses map[int64]monitor.Status) []check {
	var out []check
	for _, m := range monitors {
		target := fmt.Sprint(m.ID)
		if !m.Enabled || (rule.Target != "" && rule.Target != target) {
			continue
		}
		st, ok := statuses[m.ID]
		if !ok {
			continue
		}
		c := check{target: target, name: m.Name}
		switch rule.Kind {
		case "monitor_down":
			c.breach = st.State == monitor.StateDown
			c.msg = fmt.Sprintf("监控 %s 故障", m.Name)
			if st.Last != nil && st.Last.Error != "" {
				c.msg += "：" + st.Last.Error
			}
		case "cert_expiry":
			if st.Last == nil || st.Last.CertExpire == 0 {
				continue
			}
			days := time.Until(time.Unix(st.Last.CertExpire, 0)).Hours() / 24
			c.value = days
			c.breach = days < rule.Threshold
			c.msg = fmt.Sprintf("监控 %s 证书将在 %.0f 天后过期", m.Name, days)
		}
		out = append(out, c)
	}
	return out
}

func (e *Engine) transition(ctx context.Context, rule *store.AlertRule, k key, c check) {
	st, ok := e.states[k]
	if !ok {
		st = &state{}
		e.states[k] = st
	}
	now := time.Now()

	if !c.breach {
		st.pendingSince = time.Time{}
		if st.eventID != 0 {
			_ = e.store.ResolveAlertEvent(ctx, st.eventID, now.UnixMilli())
			st.eventID = 0
			e.notify(ctx, rule, "[恢复] "+rule.Name, fmt.Sprintf("%s 已恢复正常\n时间：%s", c.name, now.Format(time.DateTime)))
			e.hub.Publish("alert", map[string]any{"rule_id": rule.ID, "target": k.target, "state": "resolved"})
		}
		return
	}
	if st.eventID != 0 {
		return
	}
	if st.pendingSince.IsZero() {
		st.pendingSince = now
	}
	if now.Sub(st.pendingSince) < time.Duration(rule.DurationS)*time.Second {
		return
	}

	ev := &store.AlertEvent{
		RuleID: rule.ID, Target: k.target, TargetName: c.name, State: "firing",
		Message: c.msg, Value: c.value, StartedAt: now.UnixMilli(),
	}
	if err := e.store.InsertAlertEvent(ctx, ev); err != nil {
		e.log.Error("insert alert event", "err", err)
		return
	}
	st.eventID = ev.ID
	e.notify(ctx, rule, "[告警] "+rule.Name, fmt.Sprintf("%s\n时间：%s", c.msg, now.Format(time.DateTime)))
	e.hub.Publish("alert", map[string]any{"rule_id": rule.ID, "target": k.target, "state": "firing"})
}

func (e *Engine) notify(ctx context.Context, rule *store.AlertRule, title, body string) {
	channels, err := e.store.ListChannels(ctx)
	if err != nil {
		return
	}
	wanted := map[int64]bool{}
	for _, id := range rule.ChannelIDs {
		wanted[id] = true
	}
	for _, ch := range channels {
		if !ch.Enabled || (len(wanted) > 0 && !wanted[ch.ID]) {
			continue
		}
		if err := e.store.EnqueueNotification(ctx, ch.ID, title, body); err != nil {
			e.log.Error("enqueue notification", "err", err)
		}
	}
}

func percent(used, total uint64) float64 {
	if total == 0 {
		return 0
	}
	return float64(used) / float64(total) * 100
}
