// Package plugins stores plugin packages, sends them to hosts and keeps
// what they report. The server never runs a plugin itself, and a host only
// runs one after it has been trusted on that host.
package plugins

import (
	"archive/zip"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/AxT-Team/ACAgent/internal/plugin"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	indexSettingKey = "plugin_index_url"
	maxIndexSize    = 1 << 20
	maxIndexEntries = 500
	fetchTimeout    = 2 * time.Minute
	SourceUpload    = "upload"
)

// agent states, as reported by acagent
var agentStates = map[string]bool{
	"disabled": true, "rejected": true, "downloading": true, "untrusted": true, "running": true, "error": true,
}

// IndexEntry is one plugin offered by a plugin index.
type IndexEntry struct {
	Name        string `json:"name"`
	Title       string `json:"title"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Author      string `json:"author"`
	Homepage    string `json:"homepage"`
	// Icon is a Lucide icon name, as in plugin.json.
	Icon   string `json:"icon,omitempty"`
	URL    string `json:"url"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
	// Signature is the official signature of the package (see
	// plugin.VerifyOfficial). Official is set by acserver, never read from
	// the index.
	Signature string `json:"signature,omitempty"`
	Official  bool   `json:"official"`
}

type Service struct {
	store *store.Store
	dir   string
	log   *slog.Logger
	http  *http.Client

	secret []byte // keys page tokens, new on every start

	mu      sync.Mutex
	plugins map[string]*store.Plugin
	pages   map[string]string // plugin ID -> its page file in the package
	schemas map[string]*plugin.ConfigSchema
	icons   map[string]string
	resync  func(context.Context) error
}

func New(st *store.Store, dataDir string, log *slog.Logger) *Service {
	secret := make([]byte, 32)
	_, _ = rand.Read(secret)
	return &Service{
		store: st, dir: filepath.Join(dataDir, "plugins"), log: log,
		http:    &http.Client{Timeout: fetchTimeout},
		plugins: map[string]*store.Plugin{},
		secret:  secret,
	}
}

// SetResync sets the function that pushes task lists to agents.
func (s *Service) SetResync(f func(context.Context) error) { s.resync = f }

func (s *Service) Start(ctx context.Context) error {
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	return s.load(ctx)
}

func (s *Service) load(ctx context.Context) error {
	list, err := s.store.ListPlugins(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	known, knownSchemas, knownIcons := s.pages, s.schemas, s.icons
	s.mu.Unlock()
	// the page file and config schema come from the manifest; a package
	// never changes, so each one is opened once
	pages := map[string]string{}
	schemas := map[string]*plugin.ConfigSchema{}
	icons := map[string]string{}
	for _, p := range list {
		page, ok := known[p.ID]
		schema, icon := knownSchemas[p.ID], knownIcons[p.ID]
		if !ok {
			pkg, err := plugin.OpenFile(s.packagePath(p.ID))
			if err != nil || pkg.ID != p.ID {
				s.log.Warn("plugin package unreadable, its page and config form are not available", "plugin", p.Name, "err", err)
				continue
			}
			page, schema, icon = pkg.Manifest.Page, pkg.Manifest.ConfigSchema, pkg.Manifest.Icon
		}
		pages[p.ID] = page
		if icon != "" {
			icons[p.ID] = icon
		}
		if schema != nil {
			schemas[p.ID] = schema
		}
	}
	s.mu.Lock()
	s.plugins = map[string]*store.Plugin{}
	for _, p := range list {
		s.plugins[p.ID] = p
	}
	s.pages, s.schemas, s.icons = pages, schemas, icons
	s.mu.Unlock()
	return nil
}

// Reload re-reads plugins and pushes new task lists.
func (s *Service) Reload(ctx context.Context) error {
	if err := s.load(ctx); err != nil {
		return err
	}
	if s.resync != nil {
		return s.resync(ctx)
	}
	return nil
}

// Covers reports whether an enabled plugin is sent to the host.
func Covers(p *store.Plugin, agentID string) bool {
	return p.Enabled && !p.PanelOnly && (p.AllAgents || slices.Contains(p.Agents, agentID))
}

// AddTasks implements monitor.TaskSource.
func (s *Service) AddTasks(agentID string, sync *pb.TaskSync) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range s.plugins {
		if Covers(p, agentID) {
			sync.Plugins = append(sync.Plugins, &pb.PluginTask{
				Id: p.ID, Name: p.Name, Version: p.Version, Size: uint64(p.Size), Config: p.Config, Signature: p.Signature,
			})
		}
	}
	slices.SortFunc(sync.Plugins, func(a, b *pb.PluginTask) int { return strings.Compare(a.GetId(), b.GetId()) })
}

func (s *Service) packagePath(id string) string {
	return filepath.Join(s.dir, id+".zip")
}

// PackageFor returns the package file an agent may download: only plugins
// currently sent to that host.
func (s *Service) PackageFor(agentID, id string) (string, bool) {
	s.mu.Lock()
	p := s.plugins[id]
	ok := p != nil && Covers(p, agentID)
	s.mu.Unlock()
	if !ok {
		return "", false
	}
	return s.packagePath(id), true
}

// Install checks a package and stores it. It is not sent anywhere until
// it is enabled for hosts. signature is an official signature of the
// package or ""; one that does not verify is refused.
func (s *Service) Install(ctx context.Context, data []byte, source, signature string) (*store.Plugin, error) {
	pkg, err := plugin.Open(data)
	if err != nil {
		return nil, err
	}
	if signature != "" && !plugin.VerifyOfficial(pkg.ID, signature) {
		return nil, errors.New("官方签名无效：插件包不是 AxT-Team 签名的版本，已拒绝安装")
	}
	m := pkg.Manifest
	p := &store.Plugin{
		ID: pkg.ID, Name: m.Name, Title: m.Title, Version: m.Version, Description: m.Description,
		Author: m.Author, Homepage: m.Homepage, Mode: m.Mode, IntervalS: m.IntervalS,
		HasPage: m.Page != "", Size: pkg.Size, Source: source, Agents: []string{},
		PanelOnly: m.PanelOnly(), Signature: signature,
	}
	tmp := s.packagePath(p.ID) + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, s.packagePath(p.ID)); err != nil {
		return nil, err
	}
	replaced, err := s.store.InstallPlugin(ctx, p)
	if err != nil {
		return nil, err
	}
	if replaced != "" {
		_ = os.Remove(s.packagePath(replaced))
	}
	s.log.Info("plugin installed", "name", p.Name, "version", p.Version, "id", p.ID, "source", source)
	return p, s.Reload(ctx)
}

// Schema returns the config schema of a plugin, or nil without one.
// Icon returns the Lucide icon name the plugin's manifest declares, or "".
func (s *Service) Icon(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.icons[id]
}

func (s *Service) Schema(id string) *plugin.ConfigSchema {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.schemas[id]
}

// MaskedConfig returns the config of p as the panel may show it: secrets
// are replaced by masks naming them. Only agents get the real values.
func (s *Service) MaskedConfig(p *store.Plugin) string {
	schema := s.Schema(p.ID)
	if schema == nil || !schema.HasSecrets() {
		return p.Config
	}
	var cfg map[string]any
	if json.Unmarshal([]byte(p.Config), &cfg) != nil || cfg == nil {
		return "{}"
	}
	schema.MaskSecrets(cfg)
	out, _ := json.Marshal(cfg)
	return string(out)
}

func (s *Service) Delete(ctx context.Context, id string) error {
	if err := s.store.DeletePlugin(ctx, id); err != nil {
		return err
	}
	_ = os.Remove(s.packagePath(id))
	return s.Reload(ctx)
}

// pageToken names a plugin in the URLs its page is served from. The page
// runs without a session, so the token is what keeps the files from being
// listed by anyone who merely knows a package ID.
func (s *Service) pageToken(id string) string {
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(id))
	return hex.EncodeToString(mac.Sum(nil)[:16])
}

// PageURL returns where the page of a plugin is served, or "" without one.
func (s *Service) PageURL(id string) string {
	s.mu.Lock()
	page := s.pages[id]
	s.mu.Unlock()
	if page == "" {
		return ""
	}
	return "/api/public/plugin/" + s.pageToken(id) + "/" + page
}

// PageFile returns a file of the package named by a page token.
func (s *Service) PageFile(token, name string) ([]byte, error) {
	s.mu.Lock()
	id := ""
	for pid := range s.pages {
		if hmac.Equal([]byte(s.pageToken(pid)), []byte(token)) {
			id = pid
		}
	}
	s.mu.Unlock()
	if id == "" {
		return nil, store.ErrNotFound
	}
	zr, err := zip.OpenReader(s.packagePath(id))
	if err != nil {
		return nil, err
	}
	defer zr.Close()
	for _, f := range zr.File {
		if f.Name != name || !f.Mode().IsRegular() {
			continue
		}
		if f.UncompressedSize64 > plugin.MaxPageSize {
			return nil, errors.New("file is too large to serve")
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		return io.ReadAll(io.LimitReader(rc, plugin.MaxPageSize))
	}
	return nil, store.ErrNotFound
}

// RecordStatus implements gateway.Plugins. Only plugins sent to the host
// are recorded, and a state it no longer mentions is dropped.
func (s *Service) RecordStatus(ctx context.Context, agentID string, st *pb.PluginStatus) {
	seen := map[string]bool{}
	for _, ps := range st.GetPlugins() {
		if !s.covers(ps.GetId(), agentID) || !agentStates[ps.GetState()] || seen[ps.GetId()] {
			continue
		}
		seen[ps.GetId()] = true
		errText := strings.ToValidUTF8(ps.GetError(), "")
		if len(errText) > 256 {
			errText = errText[:256]
		}
		if err := s.store.SetPluginState(ctx, store.PluginState{PluginID: ps.GetId(), AgentID: agentID, State: ps.GetState(), Error: errText}); err != nil {
			s.log.Error("save plugin state", "err", err)
		}
	}
}

// RecordReport implements gateway.Plugins.
func (s *Service) RecordReport(ctx context.Context, agentID string, r *pb.PluginReport) {
	if !s.covers(r.GetPluginId(), agentID) {
		return
	}
	rep := store.PluginReport{
		PluginID: r.GetPluginId(), AgentID: agentID, TS: r.GetTsUnixMs(), OK: r.GetOk(), DurationMs: r.GetDurationMs(),
	}
	if now := time.Now().UnixMilli(); rep.TS <= 0 || rep.TS > now+60_000 {
		rep.TS = now
	}
	if rep.OK {
		if len(r.GetData()) > plugin.MaxReportSize || !json.Valid(r.GetData()) {
			rep.OK, rep.Error = false, "plugin output is not valid JSON or is too large"
		} else {
			rep.Data = r.GetData()
		}
	} else {
		rep.Error = strings.ToValidUTF8(r.GetError(), "")
		if len(rep.Error) > 1024 {
			rep.Error = rep.Error[:1024]
		}
	}
	if err := s.store.AddPluginReport(ctx, rep); err != nil {
		s.log.Error("save plugin report", "err", err)
	}
}

func (s *Service) covers(id, agentID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.plugins[id]
	return p != nil && Covers(p, agentID)
}

// Plugin index

func (s *Service) IndexURL(ctx context.Context) string {
	raw, err := s.store.Setting(ctx, indexSettingKey)
	if err != nil {
		return ""
	}
	return string(raw)
}

func (s *Service) SetIndexURL(ctx context.Context, raw string) error {
	raw = strings.TrimSpace(raw)
	if raw != "" {
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || len(raw) > 512 {
			return errors.New("插件仓库地址必须是 http(s) URL")
		}
	}
	return s.store.SetSetting(ctx, indexSettingKey, []byte(raw))
}

// Index fetches the configured plugin index.
func (s *Service) Index(ctx context.Context) ([]IndexEntry, error) {
	indexURL := s.IndexURL(ctx)
	if indexURL == "" {
		return []IndexEntry{}, nil
	}
	data, err := s.fetch(ctx, indexURL, maxIndexSize)
	if err != nil {
		return nil, err
	}
	var doc struct {
		Plugins []IndexEntry `json:"plugins"`
	}
	if err := json.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("插件仓库索引不是有效的 JSON：%w", err)
	}
	base, _ := url.Parse(indexURL)
	out := []IndexEntry{}
	for _, e := range doc.Plugins {
		e.SHA256 = strings.ToLower(e.SHA256)
		ref, err := url.Parse(e.URL)
		if err != nil || !plugin.ValidID(e.SHA256) || e.Name == "" || len(out) == maxIndexEntries {
			continue
		}
		abs := base.ResolveReference(ref)
		if abs.Scheme != "https" && abs.Scheme != "http" {
			continue
		}
		e.URL = abs.String()
		if e.Title == "" {
			e.Title = e.Name
		}
		e.Official = plugin.VerifyOfficial(e.SHA256, e.Signature)
		out = append(out, e)
	}
	return out, nil
}

// InstallFromIndex downloads the index entry with the given hash and
// installs it if the download matches that hash.
func (s *Service) InstallFromIndex(ctx context.Context, sha string) (*store.Plugin, error) {
	entries, err := s.Index(ctx)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if e.SHA256 != sha {
			continue
		}
		data, err := s.fetch(ctx, e.URL, plugin.MaxPackageSize)
		if err != nil {
			return nil, err
		}
		if plugin.ID(data) != sha {
			return nil, errors.New("下载的插件包与仓库索引中的 sha256 不一致，已拒绝安装")
		}
		return s.Install(ctx, data, e.URL, e.Signature)
	}
	return nil, errors.New("插件仓库中没有这个插件")
}

func (s *Service) fetch(ctx context.Context, rawURL string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "acserver")
	resp, err := s.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("下载失败：%w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("下载失败：%s 返回 %s", rawURL, resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, fmt.Errorf("下载失败：%w", err)
	}
	if int64(len(data)) > limit {
		return nil, errors.New("下载失败：文件超过大小上限")
	}
	return data, nil
}
