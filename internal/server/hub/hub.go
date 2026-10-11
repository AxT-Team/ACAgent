// Package hub holds live agent state in memory and fans out events to
// browser subscribers.
package hub

import (
	"encoding/json"
	"sync"
	"time"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

// AgentConn is the server side of a connected agent.
type AgentConn interface {
	Send(env *pb.Envelope) bool
	Close()
}

type Disk struct {
	Mountpoint string `json:"mountpoint"`
	Used       uint64 `json:"used"`
	Total      uint64 `json:"total"`
}

type Temperature struct {
	Sensor  string  `json:"sensor"`
	Celsius float32 `json:"celsius"`
}

type Latest struct {
	TS          int64         `json:"ts"`
	CPU         float32       `json:"cpu"`
	Load1       float32       `json:"load1"`
	Load5       float32       `json:"load5"`
	Load15      float32       `json:"load15"`
	MemUsed     uint64        `json:"mem_used"`
	SwapUsed    uint64        `json:"swap_used"`
	DiskUsed    uint64        `json:"disk_used"`
	Disks       []Disk        `json:"disks"`
	NetIn       uint64        `json:"net_in"`
	NetOut      uint64        `json:"net_out"`
	NetInTotal  uint64        `json:"net_in_total"`
	NetOutTotal uint64        `json:"net_out_total"`
	DiskRead    uint64        `json:"disk_read"`
	DiskWrite   uint64        `json:"disk_write"`
	TCP         uint32        `json:"tcp"`
	UDP         uint32        `json:"udp"`
	Procs       uint32        `json:"procs"`
	Uptime      uint64        `json:"uptime"`
	Temps       []Temperature `json:"temps"`
}

type AgentState struct {
	ID          string  `json:"id"`
	Online      bool    `json:"online"`
	ConnectedAt int64   `json:"connected_at"`
	LastSeen    int64   `json:"last_seen"`
	Endpoint    string  `json:"endpoint"`
	RTTMs       uint32  `json:"rtt_ms"`
	Latest      *Latest `json:"latest"`
}

type Event struct {
	Type string `json:"type"`
	Data any    `json:"data"`
}

type entry struct {
	state AgentState
	conn  AgentConn
}

type Hub struct {
	mu     sync.RWMutex
	agents map[string]*entry
	subs   map[chan []byte]struct{}
}

func New() *Hub {
	return &Hub{agents: map[string]*entry{}, subs: map[chan []byte]struct{}{}}
}

func (h *Hub) get(id string) *entry {
	e, ok := h.agents[id]
	if !ok {
		e = &entry{state: AgentState{ID: id}}
		h.agents[id] = e
	}
	return e
}

// Connect registers a new connection and closes any previous one.
func (h *Hub) Connect(id string, conn AgentConn, endpoint string, rttMs uint32) {
	h.mu.Lock()
	e := h.get(id)
	old := e.conn
	now := time.Now().UnixMilli()
	e.conn = conn
	e.state.Online = true
	e.state.ConnectedAt = now
	e.state.LastSeen = now
	e.state.Endpoint = endpoint
	e.state.RTTMs = rttMs
	state := e.state
	h.mu.Unlock()

	if old != nil {
		old.Close()
	}
	h.Publish("agent", state)
}

func (h *Hub) Disconnect(id string, conn AgentConn) {
	h.mu.Lock()
	e, ok := h.agents[id]
	if !ok || e.conn != conn {
		h.mu.Unlock()
		return
	}
	e.conn = nil
	e.state.Online = false
	state := e.state
	h.mu.Unlock()
	h.Publish("agent", state)
}

// Kick closes the connection of a deleted or re-keyed agent.
func (h *Hub) Kick(id string) {
	h.mu.Lock()
	e, ok := h.agents[id]
	var conn AgentConn
	if ok {
		conn = e.conn
		delete(h.agents, id)
	}
	h.mu.Unlock()
	if conn != nil {
		conn.Close()
	}
}

func (h *Hub) Touch(id string) {
	h.mu.Lock()
	h.get(id).state.LastSeen = time.Now().UnixMilli()
	h.mu.Unlock()
}

func (h *Hub) Update(id string, latest *Latest) {
	h.mu.Lock()
	e := h.get(id)
	e.state.Latest = latest
	e.state.LastSeen = time.Now().UnixMilli()
	state := e.state
	h.mu.Unlock()
	h.Publish("agent", state)
}

func (h *Hub) State(id string) (AgentState, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	e, ok := h.agents[id]
	if !ok {
		return AgentState{ID: id}, false
	}
	return e.state, true
}

func (h *Hub) Send(id string, env *pb.Envelope) bool {
	h.mu.RLock()
	e, ok := h.agents[id]
	var conn AgentConn
	if ok {
		conn = e.conn
	}
	h.mu.RUnlock()
	if conn == nil {
		return false
	}
	return conn.Send(env)
}

// Subscribe returns a channel of JSON encoded events.
func (h *Hub) Subscribe() (<-chan []byte, func()) {
	ch := make(chan []byte, 64)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs, ch)
		h.mu.Unlock()
	}
}

func (h *Hub) Publish(eventType string, data any) {
	payload, err := json.Marshal(Event{Type: eventType, Data: data})
	if err != nil {
		return
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for ch := range h.subs {
		select {
		case ch <- payload:
		default:
		}
	}
}

// LatestFromProto converts a wire sample into the API representation.
func LatestFromProto(s *pb.MetricSample) *Latest {
	l := &Latest{
		TS: s.GetTsUnixMs(), CPU: s.GetCpuPercent(),
		Load1: s.GetLoad1(), Load5: s.GetLoad5(), Load15: s.GetLoad15(),
		MemUsed: s.GetMemUsed(), SwapUsed: s.GetSwapUsed(), DiskUsed: s.GetDiskUsed(),
		NetIn: s.GetNetInBps(), NetOut: s.GetNetOutBps(),
		NetInTotal: s.GetNetInTotal(), NetOutTotal: s.GetNetOutTotal(),
		DiskRead: s.GetDiskReadBps(), DiskWrite: s.GetDiskWriteBps(),
		TCP: s.GetTcpConns(), UDP: s.GetUdpConns(), Procs: s.GetProcessCount(),
		Uptime: s.GetUptimeSeconds(),
		Disks:  []Disk{}, Temps: []Temperature{},
	}
	for _, d := range s.GetDisks() {
		l.Disks = append(l.Disks, Disk{Mountpoint: d.GetMountpoint(), Used: d.GetUsed(), Total: d.GetTotal()})
	}
	for _, t := range s.GetTemperatures() {
		l.Temps = append(l.Temps, Temperature{Sensor: t.GetSensor(), Celsius: t.GetCelsius()})
	}
	return l
}
