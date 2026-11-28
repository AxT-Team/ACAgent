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

	"github.com/AxT-Team/ACAgent/internal/filescan"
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

// FileReports consumes file size reports.
type FileReports interface {
	Record(ctx context.Context, agentID string, reports []*pb.FileReport)
}

// ProcessReports consumes process snapshots.
type ProcessReports interface {
	Record(ctx context.Context, agentID string, memTotal uint64, snap *pb.ProcessSnapshot)
}

// Plugins serves plugin packages to the hosts they are sent to and consumes
// what plugins report.
type Plugins interface {
	PackageFor(agentID, id string) (path string, ok bool)
	RecordStatus(ctx context.Context, agentID string, st *pb.PluginStatus)
	RecordReport(ctx context.Context, agentID string, r *pb.PluginReport)
}

type Gateway struct {
	store          *store.Store
	hub            *hub.Hub
	tasks          Tasks
	files          FileReports
	procs          ProcessReports
	plugins        Plugins
	reportInterval uint32
	clientIP       func(*http.Request) string
	log            *slog.Logger

	// agent sessions outlive their HTTP request once the connection is
	// hijacked, so Shutdown ends them through this context instead
	base     context.Context
	stop     context.CancelFunc
	mu       sync.Mutex
	closing  bool
	sessions sync.WaitGroup
}

func New(st *store.Store, h *hub.Hub, tasks Tasks, files FileReports, procs ProcessReports, plugins Plugins, reportInterval uint32, clientIP func(*http.Request) string, log *slog.Logger) *Gateway {
	base, stop := context.WithCancel(context.Background())
	return &Gateway{
		store: st, hub: h, tasks: tasks, files: files, procs: procs, plugins: plugins, reportInterval: reportInterval, clientIP: clientIP, log: log,
		base: base, stop: stop,
	}
}

// Shutdown closes every agent connection and waits until their handlers
// have finished writing, or until ctx expires. Agents reconnect on their own.
func (g *Gateway) Shutdown(ctx context.Context) error {
	g.mu.Lock()
	g.closing = true
	g.mu.Unlock()
	g.stop()
	done := make(chan struct{})
	go func() {
		g.sessions.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.mu.Lock()
	if g.closing {
		g.mu.Unlock()
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
		return
	}
	g.sessions.Add(1)
	g.mu.Unlock()
	defer g.sessions.Done()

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
	// Cancelling a pending read makes the websocket library drop the
	// connection without a close frame, so shutdown closes the connection
	// with a handshake instead and the session's own context stays live.
	session, end := context.WithCancel(context.Background())
	go func() {
		select {
		case <-g.base.Done():
			c.closeWith(websocket.StatusGoingAway, "server shutting down")
		case <-session.Done():
		}
	}()
	err = g.serve(session, c, agent, g.clientIP(r), log)
	end()
	c.Close()
	g.hub.Disconnect(agent.ID, c)
	log.Info("agent disconnected", "err", err)
}

// ServePackage lets an agent download a plugin package that is currently
// sent to it. The agent checks the SHA-256 itself and runs nothing that
// was not trusted on its host.
func (g *Gateway) ServePackage(w http.ResponseWriter, r *http.Request) {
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
	path, ok := g.plugins.PackageFor(agent.ID, r.PathValue("id"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	http.ServeFile(w, r, path)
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
			lastSeq = g.sequenced(ctx, agent.ID, lastSeq, body.ProbeResults.GetSeq(), c, func() {
				g.tasks.RecordAgentResults(ctx, agent.ID, body.ProbeResults.GetResults())
			})
		case *pb.Envelope_FileReports:
			lastSeq = g.sequenced(ctx, agent.ID, lastSeq, body.FileReports.GetSeq(), c, func() {
				g.files.Record(ctx, agent.ID, body.FileReports.GetReports())
			})
		case *pb.Envelope_Processes:
			lastSeq = g.sequenced(ctx, agent.ID, lastSeq, body.Processes.GetSeq(), c, func() {
				g.procs.Record(ctx, agent.ID, info.MemTotal, body.Processes)
			})
		case *pb.Envelope_PluginStatus:
			lastSeq = g.sequenced(ctx, agent.ID, lastSeq, body.PluginStatus.GetSeq(), c, func() {
				g.plugins.RecordStatus(ctx, agent.ID, body.PluginStatus)
			})
		case *pb.Envelope_PluginReport:
			lastSeq = g.sequenced(ctx, agent.ID, lastSeq, body.PluginReport.GetSeq(), c, func() {
				g.plugins.RecordReport(ctx, agent.ID, body.PluginReport)
			})
		case *pb.Envelope_Ping:
			g.hub.Touch(agent.ID)
			c.Send(&pb.Envelope{Body: &pb.Envelope_Pong{Pong: &pb.Pong{ServerTimeUnixMs: time.Now().UnixMilli()}}})
		case *pb.Envelope_HostInfo:
			info = hostInfoFromProto(body.HostInfo)
			_ = g.store.UpdateAgentConnection(ctx, agent.ID, info, hello.GetAgentVersion(), hello.GetEndpoint(), remoteIP)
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

// sequenced runs record once per sequence number, so replayed reports are
// acknowledged without being stored twice.
func (g *Gateway) sequenced(ctx context.Context, agentID string, lastSeq, seq uint64, c *conn, record func()) uint64 {
	if seq > lastSeq {
		record()
		lastSeq = seq
		_ = g.store.UpdateAgentSeq(ctx, agentID, lastSeq)
	}
	c.Send(ackEnvelope(lastSeq))
	return lastSeq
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
	c.closeWith(websocket.StatusNormalClosure, "")
}

// closeWith runs the close handshake once; later calls are no-ops.
func (c *conn) closeWith(code websocket.StatusCode, reason string) {
	c.closeOnce.Do(func() {
		close(c.closed)
		_ = c.ws.Close(code, reason)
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
	f := h.GetFeatures()
	roots := []string{}
	for _, r := range f.GetFileRoots() {
		if len(roots) == 32 {
			break
		}
		roots = append(roots, filescan.CleanName(r))
	}
	return store.HostInfo{
		Hostname: h.GetHostname(), OS: h.GetOs(), Platform: h.GetPlatform(), Kernel: h.GetKernel(),
		Arch: h.GetArch(), Virtualization: h.GetVirtualization(), CPUModel: h.GetCpuModel(),
		CPUCores: h.GetCpuCores(), MemTotal: h.GetMemTotal(), SwapTotal: h.GetSwapTotal(),
		DiskTotal: h.GetDiskTotal(), BootTime: h.GetBootTimeUnix(),
		Features: store.AgentFeatures{
			Files: f.GetFiles(), FileRoots: roots, Processes: f.GetProcesses(), ProcessCmdline: f.GetProcessCmdline(),
			Plugins: f.GetPlugins(),
		},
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
