// Package gateway accepts agent WebSocket connections. Agents are
// authenticated by bearer token and may only send reports; the server only
// replies with declarative messages.
package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"

	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	maxFrameSize = 1 << 20
	readTimeout  = 90 * time.Second
	writeTimeout = 10 * time.Second
	sendQueue    = 32
)

// Tasks provides probe tasks and consumes probe results.
type Tasks interface {
	TasksFor(ctx context.Context, agentID string) *pb.TaskSync
	RecordAgentResults(ctx context.Context, agentID string, results []*pb.ProbeResult)
}

type Gateway struct {
	store          *store.Store
	hub            *hub.Hub
	tasks          Tasks
	reportInterval uint32
	clientIP       func(*http.Request) string
	log            *slog.Logger
}

func New(st *store.Store, h *hub.Hub, tasks Tasks, reportInterval uint32, clientIP func(*http.Request) string, log *slog.Logger) *Gateway {
	return &Gateway{store: st, hub: h, tasks: tasks, reportInterval: reportInterval, clientIP: clientIP, log: log}
}

func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || token == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	agent, err := g.store.AgentByTokenHash(r.Context(), HashToken(token))
	if err != nil {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{CompressionMode: websocket.CompressionDisabled})
	if err != nil {
		return
	}
	ws.SetReadLimit(maxFrameSize)

	c := &conn{
		ws:     ws,
		send:   make(chan *pb.Envelope, sendQueue),
		closed: make(chan struct{}),
	}
	log := g.log.With("agent", agent.ID, "name", agent.Name)
	err = g.serve(context.WithoutCancel(r.Context()), c, agent, g.clientIP(r), log)
	c.Close()
	g.hub.Disconnect(agent.ID, c)
	log.Info("agent disconnected", "err", err)
}

func (g *Gateway) serve(ctx context.Context, c *conn, agent *store.Agent, remoteIP string, log *slog.Logger) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go c.writeLoop(ctx)

	first, err := c.read(ctx)
	if err != nil {
		return err
	}
	hello := first.GetHello()
	if hello == nil {
		return errors.New("expected hello")
	}

	info := hostInfoFromProto(hello.GetHostInfo())
	if err := g.store.UpdateAgentConnection(ctx, agent.ID, info, hello.GetAgentVersion(), hello.GetEndpoint(), remoteIP); err != nil {
		return err
	}

	lastSeq := agent.LastSeq
	tasks := g.tasks.TasksFor(ctx, agent.ID)
	c.Send(&pb.Envelope{Body: &pb.Envelope_HelloAck{HelloAck: &pb.HelloAck{
		ServerTimeUnixMs: time.Now().UnixMilli(),
		ReportIntervalS:  g.reportInterval,
		ResumeFromSeq:    lastSeq + 1,
		TasksVersion:     tasks.GetVersion(),
	}}})
	c.Send(&pb.Envelope{Body: &pb.Envelope_TaskSync{TaskSync: tasks}})

	g.hub.Connect(agent.ID, c, hello.GetEndpoint(), hello.GetEndpointRttMs())
	log.Info("agent connected", "endpoint", hello.GetEndpoint(), "ip", remoteIP, "version", hello.GetAgentVersion())

	for {
		env, err := c.read(ctx)
		if err != nil {
			return err
		}
		switch body := env.GetBody().(type) {
		case *pb.Envelope_Metrics:
			lastSeq = g.handleMetrics(ctx, agent.ID, lastSeq, body.Metrics, c, log)
		case *pb.Envelope_ProbeResults:
			seq := body.ProbeResults.GetSeq()
			if seq > lastSeq {
				g.tasks.RecordAgentResults(ctx, agent.ID, body.ProbeResults.GetResults())
				lastSeq = seq
				_ = g.store.UpdateAgentSeq(ctx, agent.ID, lastSeq)
			}
			c.Send(ackEnvelope(lastSeq))
		case *pb.Envelope_Ping:
			g.hub.Touch(agent.ID)
			c.Send(&pb.Envelope{Body: &pb.Envelope_Pong{Pong: &pb.Pong{ServerTimeUnixMs: time.Now().UnixMilli()}}})
		case *pb.Envelope_HostInfo:
			_ = g.store.UpdateAgentConnection(ctx, agent.ID, hostInfoFromProto(body.HostInfo), hello.GetAgentVersion(), hello.GetEndpoint(), remoteIP)
		default:
			log.Warn("ignoring unexpected message from agent")
		}
	}
}

func (g *Gateway) handleMetrics(ctx context.Context, agentID string, lastSeq uint64, m *pb.MetricsReport, c *conn, log *slog.Logger) uint64 {
	if m.GetSeq() <= lastSeq {
		c.Send(ackEnvelope(lastSeq))
		return lastSeq
	}
	samples := m.GetSamples()
	points := make([]store.MetricPoint, 0, len(samples))
	for _, s := range samples {
		points = append(points, pointFromProto(s))
	}
	if err := g.store.InsertMetrics(ctx, agentID, points); err != nil {
		log.Error("insert metrics", "err", err)
		return lastSeq
	}
	if len(samples) > 0 {
		g.hub.Update(agentID, hub.LatestFromProto(samples[len(samples)-1]))
	}
	if m.GetDroppedCount() > 0 {
		log.Warn("agent dropped buffered reports", "count", m.GetDroppedCount())
	}
	_ = g.store.UpdateAgentSeq(ctx, agentID, m.GetSeq())
	c.Send(ackEnvelope(m.GetSeq()))
	return m.GetSeq()
}

func ackEnvelope(seq uint64) *pb.Envelope {
	return &pb.Envelope{Body: &pb.Envelope_Ack{Ack: &pb.Ack{UpToSeq: seq}}}
}

// conn implements hub.AgentConn.
type conn struct {
	ws        *websocket.Conn
	send      chan *pb.Envelope
	closed    chan struct{}
	closeOnce sync.Once
}

func (c *conn) Send(env *pb.Envelope) bool {
	select {
	case <-c.closed:
		return false
	case c.send <- env:
		return true
	default:
		return false
	}
}

func (c *conn) Close() {
	c.closeOnce.Do(func() {
		close(c.closed)
		_ = c.ws.Close(websocket.StatusNormalClosure, "")
	})
}

func (c *conn) writeLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.closed:
			return
		case env := <-c.send:
			data, err := proto.Marshal(env)
			if err != nil {
				continue
			}
			wctx, cancel := context.WithTimeout(ctx, writeTimeout)
			err = c.ws.Write(wctx, websocket.MessageBinary, data)
			cancel()
			if err != nil {
				c.Close()
				return
			}
		}
	}
}

func (c *conn) read(ctx context.Context) (*pb.Envelope, error) {
	ctx, cancel := context.WithTimeout(ctx, readTimeout)
	defer cancel()
	typ, data, err := c.ws.Read(ctx)
	if err != nil {
		return nil, err
	}
	if typ != websocket.MessageBinary {
		return nil, errors.New("unexpected text frame")
	}
	env := &pb.Envelope{}
	if err := proto.Unmarshal(data, env); err != nil {
		return nil, err
	}
	return env, nil
}

func hostInfoFromProto(h *pb.HostInfo) store.HostInfo {
	return store.HostInfo{
		Hostname: h.GetHostname(), OS: h.GetOs(), Platform: h.GetPlatform(), Kernel: h.GetKernel(),
		Arch: h.GetArch(), Virtualization: h.GetVirtualization(), CPUModel: h.GetCpuModel(),
		CPUCores: h.GetCpuCores(), MemTotal: h.GetMemTotal(), SwapTotal: h.GetSwapTotal(),
		DiskTotal: h.GetDiskTotal(), BootTime: h.GetBootTimeUnix(),
	}
}

func pointFromProto(s *pb.MetricSample) store.MetricPoint {
	return store.MetricPoint{
		TS: s.GetTsUnixMs(), CPU: float64(s.GetCpuPercent()), Load1: float64(s.GetLoad1()),
		MemUsed: int64(s.GetMemUsed()), SwapUsed: int64(s.GetSwapUsed()), DiskUsed: int64(s.GetDiskUsed()),
		NetIn: int64(s.GetNetInBps()), NetOut: int64(s.GetNetOutBps()),
		DiskRead: int64(s.GetDiskReadBps()), DiskWrite: int64(s.GetDiskWriteBps()),
		TCP: int64(s.GetTcpConns()), UDP: int64(s.GetUdpConns()), Procs: int64(s.GetProcessCount()),
	}
}
