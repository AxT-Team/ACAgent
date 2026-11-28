package alert

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/files"
	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/procmon"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type nopConn struct{}

func (nopConn) Send(*pb.Envelope) bool { return true }
func (nopConn) Close()                 {}

type env struct {
	t  *testing.T
	st *store.Store
	h  *hub.Hub
	e  *Engine
}

func newEnv(t *testing.T) *env {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := hub.New()
	e := New(st, h, monitor.New(st, h, nil, log), files.New(st, log), procmon.New(st, log), 30*time.Second, log)
	if err := st.CreateAgent(context.Background(), "a1", "web-1", "", "hash"); err != nil {
		t.Fatal(err)
	}
	return &env{t, st, h, e}
}

func (v *env) channel(name string, enabled bool) int64 {
	v.t.Helper()
	c := &store.Channel{Name: name, Type: "telegram", Config: map[string]string{}, Enabled: enabled}
	if err := v.st.SaveChannel(context.Background(), c); err != nil {
		v.t.Fatal(err)
	}
	return c.ID
}

func (v *env) rule(r *store.AlertRule) *store.AlertRule {
	v.t.Helper()
	r.Enabled = true
	if err := v.st.SaveAlertRule(context.Background(), r); err != nil {
		v.t.Fatal(err)
	}
	return r
}

func (v *env) cpu(percent float32) {
	v.h.Connect("a1", nopConn{}, "", 0)
	v.h.Update("a1", &hub.Latest{CPU: percent})
}

// queued returns the channel of every notification waiting to be sent.
func (v *env) queued() []int64 {
	v.t.Helper()
	list, err := v.st.DueNotifications(context.Background(), 100)
	if err != nil {
		v.t.Fatal(err)
	}
	var ids []int64
	for _, n := range list {
		ids = append(ids, n.ChannelID)
	}
	return ids
}

func (v *env) firing() []*store.AlertEvent {
	v.t.Helper()
	evs, err := v.st.FiringEvents(context.Background())
	if err != nil {
		v.t.Fatal(err)
	}
	return evs
}

func TestRuleWithoutChannelsDoesNotNotify(t *testing.T) {
	v := newEnv(t)
	v.channel("ops", true)
	v.rule(&store.AlertRule{Name: "cpu", Kind: "cpu", Threshold: 80})
	v.cpu(95)

	v.e.evaluate(context.Background())
	if len(v.firing()) != 1 {
		t.Fatal("the alert must still be recorded")
	}
	if q := v.queued(); len(q) != 0 {
		t.Errorf("a rule without channels notified %v", q)
	}
}

func TestNotifiesSelectedEnabledChannels(t *testing.T) {
	v := newEnv(t)
	ops := v.channel("ops", true)
	v.channel("other", true)
	off := v.channel("off", false)
	v.rule(&store.AlertRule{Name: "cpu", Kind: "cpu", Threshold: 80, ChannelIDs: []int64{ops, off}})
	v.cpu(95)

	ctx := context.Background()
	v.e.evaluate(ctx)
	v.e.evaluate(ctx) // an alert that keeps firing notifies once
	if q := v.queued(); len(q) != 1 || q[0] != ops {
		t.Fatalf("queued %v, want [%d]", q, ops)
	}

	v.cpu(10)
	v.e.evaluate(ctx)
	if len(v.firing()) != 0 {
		t.Error("the alert must resolve")
	}
	if q := v.queued(); len(q) != 2 || q[1] != ops {
		t.Errorf("recovery was not sent to the same channel: %v", q)
	}
}

func TestDurationHoldsAlert(t *testing.T) {
	v := newEnv(t)
	r := v.rule(&store.AlertRule{Name: "cpu", Kind: "cpu", Threshold: 80, DurationS: 60})
	v.cpu(95)

	ctx := context.Background()
	v.e.evaluate(ctx)
	if len(v.firing()) != 0 {
		t.Fatal("fired before the duration passed")
	}
	v.e.states[key{r.ID, "a1"}].pendingSince = time.Now().Add(-2 * time.Minute)
	v.e.evaluate(ctx)
	if len(v.firing()) != 1 {
		t.Fatal("did not fire after the duration passed")
	}

	// a dip below the threshold starts the wait again
	v.cpu(10)
	v.e.evaluate(ctx)
	v.cpu(95)
	v.e.evaluate(ctx)
	if len(v.firing()) != 0 {
		t.Error("fired again without waiting")
	}
}

func TestOfflineAndRemovedRule(t *testing.T) {
	v := newEnv(t)
	r := v.rule(&store.AlertRule{Name: "offline", Kind: "offline"})
	ctx := context.Background()

	v.e.evaluate(ctx)
	evs := v.firing()
	if len(evs) != 1 || evs[0].Target != "a1" {
		t.Fatalf("an agent that never connected must be offline: %+v", evs)
	}
	v.cpu(1)
	v.e.evaluate(ctx)
	if len(v.firing()) != 0 {
		t.Fatal("the alert must resolve when the agent connects")
	}

	v.h.Disconnect("a1", nopConn{})
	v.e.evaluate(ctx)
	if len(v.firing()) != 1 {
		t.Fatal("the alert must fire on disconnect")
	}
	if err := v.st.DeleteAlertRule(ctx, r.ID); err != nil {
		t.Fatal(err)
	}
	v.e.evaluate(ctx)
	if len(v.firing()) != 0 {
		t.Error("deleting a rule must resolve its alerts")
	}
}
