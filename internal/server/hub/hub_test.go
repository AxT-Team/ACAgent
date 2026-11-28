package hub

import (
	"encoding/json"
	"testing"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type fakeConn struct {
	sent   int
	closed bool
}

func (c *fakeConn) Send(*pb.Envelope) bool { c.sent++; return true }
func (c *fakeConn) Close()                 { c.closed = true }

func TestConnectReplacesOldConnection(t *testing.T) {
	h := New()
	first, second := &fakeConn{}, &fakeConn{}
	h.Connect("a", first, "wss://one", 12)
	h.Connect("a", second, "wss://two", 34)
	if !first.closed || second.closed {
		t.Fatal("a new connection must close the previous one only")
	}
	if st, _ := h.State("a"); !st.Online || st.Endpoint != "wss://two" || st.RTTMs != 34 {
		t.Errorf("state: %+v", st)
	}

	// the old session ending late must not mark the agent offline
	h.Disconnect("a", first)
	if st, _ := h.State("a"); !st.Online {
		t.Error("a stale disconnect took the agent offline")
	}
	if !h.Send("a", &pb.Envelope{}) || second.sent != 1 || first.sent != 0 {
		t.Error("Send must use the current connection")
	}

	h.Disconnect("a", second)
	if st, _ := h.State("a"); st.Online {
		t.Error("agent still online after disconnect")
	}
	if h.Send("a", &pb.Envelope{}) {
		t.Error("Send to an offline agent must fail")
	}
}

func TestKick(t *testing.T) {
	h := New()
	c := &fakeConn{}
	h.Connect("a", c, "", 0)
	h.Kick("a")
	if !c.closed {
		t.Error("Kick must close the connection")
	}
	if _, ok := h.State("a"); ok {
		t.Error("Kick must forget the agent")
	}
	h.Kick("missing")
}

func TestPublish(t *testing.T) {
	h := New()
	ch, cancel := h.Subscribe()
	h.Update("a", LatestFromProto(&pb.MetricSample{CpuPercent: 42, Disks: []*pb.DiskUsage{{Mountpoint: "/", Used: 1, Total: 2}}}))

	var ev struct {
		Type string     `json:"type"`
		Data AgentState `json:"data"`
	}
	if err := json.Unmarshal(<-ch, &ev); err != nil {
		t.Fatal(err)
	}
	if ev.Type != "agent" || ev.Data.ID != "a" || ev.Data.Latest.CPU != 42 || len(ev.Data.Latest.Disks) != 1 {
		t.Errorf("event: %+v", ev)
	}

	// a subscriber that stops reading must not block publishers
	for range 200 {
		h.Publish("x", 1)
	}
	cancel()
	h.Publish("x", 1)
}
