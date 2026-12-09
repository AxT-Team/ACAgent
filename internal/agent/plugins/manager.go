// Package plugins downloads, verifies and runs the plugins the server asks
// for. It is the only part of acagent that starts other programs.
//
// A plugin runs only when all of these hold:
//   - plugins.enabled is set in the local config,
//   - the downloaded archive hashes to the ID the server named,
//   - that ID is in the local trust file, which is written by running
//     "acagent plugin trust <id>" on the host and never by the agent.
//
// The server therefore cannot make a host run anything its administrator
// has not approved on the host itself.
package plugins

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	"github.com/AxT-Team/ACAgent/internal/plugin"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	StateDisabled    = "disabled"
	StateRejected    = "rejected"
	StateDownloading = "downloading"
	StateUntrusted   = "untrusted"
	StateRunning     = "running"
	StateError       = "error"

	reconcileEvery  = 15 * time.Second
	downloadTimeout = 5 * time.Minute
)

type Manager struct {
	cfg     config.Plugins
	server  config.Server
	version string
	log     *slog.Logger
	http    *http.Client

	reports chan *pb.PluginReport
	status  chan *pb.PluginStatus
	wake    chan struct{}

	mu      sync.Mutex
	want    []*pb.PluginTask
	synced  bool
	runners map[string]*runner
	last    map[string]*pb.PluginState
}

func New(cfg config.Plugins, server config.Server, version string, log *slog.Logger) *Manager {
	return &Manager{
		cfg:     cfg,
		server:  server,
		version: version,
		log:     log,
		http:    &http.Client{Timeout: downloadTimeout},
		reports: make(chan *pb.PluginReport, 64),
		status:  make(chan *pb.PluginStatus, 1),
		wake:    make(chan struct{}, 1),
		runners: map[string]*runner{},
	}
}

func (m *Manager) Reports() <-chan *pb.PluginReport { return m.reports }
func (m *Manager) Status() <-chan *pb.PluginStatus  { return m.status }

// Sync replaces the set of plugins the server wants on this host.
func (m *Manager) Sync(tasks []*pb.PluginTask) {
	m.mu.Lock()
	m.want = tasks
	m.synced = true
	m.last = nil // always answer a sync with a status
	m.mu.Unlock()
	select {
	case m.wake <- struct{}{}:
	default:
	}
}

func (m *Manager) Run(ctx context.Context) {
	ticker := time.NewTicker(reconcileEvery)
	defer ticker.Stop()
	defer m.stopAll()
	for {
		select {
		case <-ctx.Done():
			return
		case <-m.wake:
		case <-ticker.C: // picks up trust file changes
		}
		m.reconcile(ctx)
	}
}

func (m *Manager) reconcile(ctx context.Context) {
	m.mu.Lock()
	want, synced := m.want, m.synced
	m.mu.Unlock()
	if !synced {
		return
	}

	states := make([]*pb.PluginState, 0, len(want))
	keep := map[string]bool{}
	if !m.cfg.Enabled {
		for _, t := range want {
			states = append(states, &pb.PluginState{Id: t.GetId(), State: StateDisabled})
		}
	} else {
		trusted, err := trustedSet(m.cfg.TrustFile)
		if err != nil {
			m.log.Error("read trust file", "path", m.cfg.TrustFile, "err", err)
			trusted = nil // unreadable trust file trusts nothing
		}
		for i, t := range want {
			st := &pb.PluginState{Id: t.GetId()}
			switch {
			case !plugin.ValidID(t.GetId()) || keep[t.GetId()]:
				st.State, st.Error = StateRejected, "invalid or duplicate plugin id"
			case i >= m.cfg.MaxPlugins:
				st.State, st.Error = StateRejected, fmt.Sprintf("more than plugins.max_plugins (%d)", m.cfg.MaxPlugins)
			case t.GetSize() > uint64(m.cfg.MaxPackageMB)<<20:
				st.State, st.Error = StateRejected, fmt.Sprintf("larger than plugins.max_package_mb (%d)", m.cfg.MaxPackageMB)
			case len(t.GetConfig()) > plugin.MaxConfigSize:
				st.State, st.Error = StateRejected, "config is too large"
			default:
				keep[t.GetId()] = true
				st.State, st.Error = m.ensure(ctx, t, trusted[t.GetId()] || (trusted[OfficialTrust] && plugin.VerifyOfficial(t.GetId(), t.GetSignature())))
			}
			states = append(states, st)
		}
	}
	m.stopExcept(keep)
	if ctx.Err() == nil {
		m.cleanup(keep)
		m.publish(states)
	}
}

// ensure moves one wanted plugin as far towards running as it may go.
func (m *Manager) ensure(ctx context.Context, t *pb.PluginTask, trusted bool) (state, errText string) {
	id := t.GetId()
	fail := func(err error) (string, string) {
		m.stop(id)
		return StateError, truncate(err.Error(), 256)
	}
	pkgPath := PackagePath(m.cfg.Dir, id)
	if got, err := plugin.FileID(pkgPath); err != nil || got != id {
		m.stop(id)
		m.publishOne(id, StateDownloading)
		if err := m.download(ctx, id, pkgPath, t.GetSize()); err != nil {
			return fail(fmt.Errorf("download: %w", err))
		}
	}
	m.saveSignature(id, t.GetSignature())
	if !trusted {
		m.stop(id)
		return StateUntrusted, ""
	}
	if r := m.runner(id); r != nil {
		if r.configText == t.GetConfig() {
			return StateRunning, ""
		}
		m.stop(id)
	}

	// The archive is read once and that same content is hashed, unpacked
	// and run, so what runs is exactly what was trusted.
	data, err := os.ReadFile(pkgPath)
	if err != nil {
		return fail(err)
	}
	if plugin.ID(data) != id {
		_ = os.Remove(pkgPath)
		return fail(errors.New("package changed on disk"))
	}
	pkg, err := plugin.Open(data)
	if err != nil {
		return fail(err)
	}
	runDir := filepath.Join(m.cfg.Dir, "run", id)
	if err := os.RemoveAll(runDir); err != nil {
		return fail(err)
	}
	if err := os.MkdirAll(filepath.Dir(runDir), 0o700); err != nil {
		return fail(err)
	}
	if err := pkg.Extract(runDir); err != nil {
		return fail(err)
	}
	dataDir := filepath.Join(m.cfg.Dir, "data", pkg.Manifest.Name)
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return fail(err)
	}
	cfgText := t.GetConfig()
	if cfgText == "" {
		cfgText = "{}"
	}
	cfgPath := filepath.Join(m.cfg.Dir, "run", id+".config.json")
	if err := os.WriteFile(cfgPath, []byte(cfgText), 0o600); err != nil {
		return fail(err)
	}

	rctx, cancel := context.WithCancel(ctx)
	r := &runner{
		id: id, manifest: pkg.Manifest, dir: runDir, dataDir: dataDir,
		config: cfgPath, configText: t.GetConfig(),
		cancel: cancel, done: make(chan struct{}), out: m.reports,
	}
	m.mu.Lock()
	m.runners[id] = r
	m.mu.Unlock()
	m.log.Info("plugin started", "name", pkg.Manifest.Name, "version", pkg.Manifest.Version, "id", id)
	go r.run(rctx)
	return StateRunning, ""
}

// saveSignature keeps a valid official signature next to the package for
// "acagent plugin list". It is informational: the running agent only
// trusts the signature from the task it verifies itself.
func (m *Manager) saveSignature(id, sig string) {
	path := SignaturePath(m.cfg.Dir, id)
	if !plugin.VerifyOfficial(id, sig) {
		_ = os.Remove(path)
		return
	}
	if old, err := os.ReadFile(path); err == nil && string(old) == sig {
		return
	}
	_ = os.WriteFile(path, []byte(sig), 0o600)
}

// download fetches the archive from the first endpoint that has it and
// keeps it only if it hashes to id.
func (m *Manager) download(ctx context.Context, id, dest string, size uint64) error {
	if err := os.MkdirAll(filepath.Dir(dest), 0o700); err != nil {
		return err
	}
	limit := int64(m.cfg.MaxPackageMB) << 20
	var lastErr error
	for _, ep := range m.server.Endpoints {
		u, err := packageURL(ep, id)
		if err != nil {
			lastErr = err
			continue
		}
		if lastErr = m.fetch(ctx, u, id, dest, limit); lastErr == nil {
			return nil
		}
	}
	if lastErr == nil {
		lastErr = errors.New("no server endpoint")
	}
	return lastErr
}

func (m *Manager) fetch(ctx context.Context, u, id, dest string, limit int64) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+m.server.Token)
	req.Header.Set("User-Agent", "acagent/"+m.version)
	resp, err := m.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("server answered %s", resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return err
	}
	if int64(len(data)) > limit {
		return errors.New("package is larger than plugins.max_package_mb")
	}
	if plugin.ID(data) != id {
		return errors.New("sha256 of the downloaded package does not match its id")
	}
	tmp := dest + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, dest)
}

// packageURL turns a ws(s) agent endpoint into the download URL next to it.
func packageURL(endpoint, id string) (string, error) {
	u, err := url.Parse(endpoint)
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "wss":
		u.Scheme = "https"
	case "ws":
		u.Scheme = "http"
	default:
		return "", fmt.Errorf("unsupported endpoint scheme %q", u.Scheme)
	}
	u.Path = "/agent/plugins/" + id
	u.RawQuery = ""
	return u.String(), nil
}

func (m *Manager) runner(id string) *runner {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.runners[id]
}

func (m *Manager) stop(id string) {
	m.mu.Lock()
	r := m.runners[id]
	delete(m.runners, id)
	m.mu.Unlock()
	if r != nil {
		r.cancel()
		<-r.done
		m.log.Info("plugin stopped", "name", r.manifest.Name, "id", id)
	}
}

func (m *Manager) stopExcept(keep map[string]bool) {
	m.mu.Lock()
	var ids []string
	for id := range m.runners {
		if !keep[id] {
			ids = append(ids, id)
		}
	}
	m.mu.Unlock()
	for _, id := range ids {
		m.stop(id)
	}
}

func (m *Manager) stopAll() { m.stopExcept(nil) }

// cleanup removes archives and unpacked copies the server no longer wants.
// Plugin data directories are kept.
func (m *Manager) cleanup(keep map[string]bool) {
	if !m.cfg.Enabled {
		return
	}
	for _, id := range Downloaded(m.cfg.Dir) {
		if !keep[id] {
			_ = os.Remove(PackagePath(m.cfg.Dir, id))
			_ = os.Remove(SignaturePath(m.cfg.Dir, id))
		}
	}
	entries, _ := os.ReadDir(filepath.Join(m.cfg.Dir, "run"))
	for _, e := range entries {
		id := e.Name()
		if len(id) >= 64 && !keep[id[:64]] {
			_ = os.RemoveAll(filepath.Join(m.cfg.Dir, "run", e.Name()))
		}
	}
}

func (m *Manager) publishOne(id, state string) {
	m.mu.Lock()
	states := make([]*pb.PluginState, 0, len(m.last)+1)
	found := false
	for _, st := range m.last {
		if st.GetId() == id {
			st = &pb.PluginState{Id: id, State: state}
			found = true
		}
		states = append(states, st)
	}
	m.mu.Unlock()
	if !found {
		states = append(states, &pb.PluginState{Id: id, State: state})
	}
	m.publish(states)
}

// publish sends the states to the server when they differ from the last
// ones sent. Only the newest status is kept if the agent loop is busy.
func (m *Manager) publish(states []*pb.PluginState) {
	next := make(map[string]*pb.PluginState, len(states))
	for _, st := range states {
		next[st.GetId()] = st
	}
	m.mu.Lock()
	same := m.last != nil && len(m.last) == len(next)
	for id, st := range next {
		if old := m.last[id]; old == nil || old.GetState() != st.GetState() || old.GetError() != st.GetError() {
			same = false
		}
	}
	m.last = next
	m.mu.Unlock()
	if same {
		return
	}
	msg := &pb.PluginStatus{Plugins: states}
	for {
		select {
		case m.status <- msg:
			return
		default:
		}
		select {
		case <-m.status:
		default:
		}
	}
}
