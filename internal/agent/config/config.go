// Package config loads the local acagent configuration file.
package config

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"gopkg.in/yaml.v3"
)

type Config struct {
	Server  Server  `yaml:"server"`
	Report  Report  `yaml:"report"`
	Collect Collect `yaml:"collect"`
	Probes  Probes  `yaml:"probes"`
	Deep    Deep    `yaml:"deep"`
	Buffer  Buffer  `yaml:"buffer"`
	Plugins Plugins `yaml:"plugins"`
}

// Plugins controls whether this host runs plugins sent by the server. Off
// by default. When on, a plugin still only runs after it has been trusted
// on this host with "acagent plugin trust <id>".
type Plugins struct {
	Enabled bool `yaml:"enabled"`
	// Dir holds downloaded packages, their unpacked copies and plugin data.
	Dir string `yaml:"dir"`
	// TrustFile lists the trusted package IDs. Keep it where the agent's
	// own user cannot write.
	TrustFile    string `yaml:"trust_file"`
	MaxPlugins   int    `yaml:"max_plugins"`
	MaxPackageMB int    `yaml:"max_package_mb"`
}

// DefaultPath is where the installers write the config file.
func DefaultPath() string {
	if runtime.GOOS == "windows" {
		return filepath.Join(programData(), "acagent", "config.yaml")
	}
	return "/etc/acagent/config.yaml"
}

func programData() string {
	if base := os.Getenv("ProgramData"); base != "" {
		return base
	}
	return `C:\ProgramData`
}

func defaultPluginPaths() (dir, trustFile string) {
	if runtime.GOOS == "windows" {
		base := programData()
		return filepath.Join(base, "acagent", "plugins"), filepath.Join(base, "acagent", "trusted-plugins")
	}
	return "/var/lib/acagent/plugins", "/etc/acagent/trusted-plugins"
}

type Server struct {
	Endpoints []string `yaml:"endpoints"`
	Selection string   `yaml:"selection"` // auto | ordered
	Token     string   `yaml:"token"`
}

type Report struct {
	Interval time.Duration `yaml:"interval"`
}

type Collect struct {
	ExcludeInterfaces  []string `yaml:"exclude_interfaces"`
	ExcludeMountpoints []string `yaml:"exclude_mountpoints"`
}

// Probes can only be changed locally; the server cannot override them.
type Probes struct {
	Enabled   *bool    `yaml:"enabled"`
	DenyCIDRs []string `yaml:"deny_cidrs"`
	MaxTasks  int      `yaml:"max_tasks"`
}

// Deep holds the optional in-depth monitoring features. Every item is off
// unless enabled here; the server can only ask for data an item allows.
type Deep struct {
	Files     DeepFiles     `yaml:"files"`
	Processes DeepProcesses `yaml:"processes"`
}

type DeepFiles struct {
	Enabled bool `yaml:"enabled"`
	// Directories the server may ask about, including everything below them.
	AllowPaths []string `yaml:"allow_paths"`
	// Paths never scanned, even inside allow_paths; the server cannot
	// override them.
	DenyPaths  []string `yaml:"deny_paths"`
	MaxTasks   int      `yaml:"max_tasks"`
	MaxEntries int      `yaml:"max_entries"` // per scan
}

type DeepProcesses struct {
	Enabled        bool          `yaml:"enabled"`
	IncludeCmdline bool          `yaml:"include_cmdline"`
	MinInterval    time.Duration `yaml:"min_interval"`
}

const (
	maxFileEntries     = 2_000_000
	minProcessInterval = 15 * time.Second
)

// defaultFileRoots is used when deep.files is enabled without allow_paths.
// /tmp and /var/tmp are left out: the systemd unit gives the agent a private
// /tmp, so it would only ever see its own empty one.
func defaultFileRoots() []string {
	if runtime.GOOS == "windows" {
		return nil
	}
	return []string{"/var/log", "/var/cache"}
}

type Buffer struct {
	MaxAge   time.Duration `yaml:"max_age"`
	MaxItems int           `yaml:"max_items"`
}

func (p Probes) IsEnabled() bool {
	return p.Enabled == nil || *p.Enabled
}

func Load(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	cfg := &Config{}
	if err := yaml.Unmarshal(data, cfg); err != nil {
		return nil, fmt.Errorf("parse config: %w", err)
	}
	cfg.applyDefaults()
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	return cfg, nil
}

func (c *Config) applyDefaults() {
	if c.Server.Selection == "" {
		c.Server.Selection = "auto"
	}
	if c.Report.Interval <= 0 {
		c.Report.Interval = 5 * time.Second
	}
	if len(c.Collect.ExcludeInterfaces) == 0 {
		c.Collect.ExcludeInterfaces = []string{"lo", "docker*", "veth*", "br-*", "virbr*", "tun*", "tailscale*"}
	}
	if c.Probes.MaxTasks <= 0 {
		c.Probes.MaxTasks = 50
	}
	if c.Deep.Files.Enabled && len(c.Deep.Files.AllowPaths) == 0 {
		c.Deep.Files.AllowPaths = defaultFileRoots()
	}
	if c.Deep.Files.MaxTasks <= 0 {
		c.Deep.Files.MaxTasks = 20
	}
	if c.Deep.Files.MaxEntries <= 0 {
		c.Deep.Files.MaxEntries = 200_000
	}
	if c.Deep.Processes.MinInterval <= 0 {
		c.Deep.Processes.MinInterval = 30 * time.Second
	}
	dir, trustFile := defaultPluginPaths()
	if c.Plugins.Dir == "" {
		c.Plugins.Dir = dir
	}
	if c.Plugins.TrustFile == "" {
		c.Plugins.TrustFile = trustFile
	}
	if c.Plugins.MaxPlugins <= 0 {
		c.Plugins.MaxPlugins = 20
	}
	if c.Plugins.MaxPackageMB <= 0 || c.Plugins.MaxPackageMB > 64 {
		c.Plugins.MaxPackageMB = 64
	}
	if c.Buffer.MaxAge <= 0 {
		c.Buffer.MaxAge = 30 * time.Minute
	}
	if c.Buffer.MaxItems <= 0 {
		c.Buffer.MaxItems = 4000
	}
}

func (c *Config) validate() error {
	if len(c.Server.Endpoints) == 0 {
		return errors.New("server.endpoints is empty")
	}
	if c.Server.Token == "" {
		return errors.New("server.token is empty")
	}
	if c.Server.Selection != "auto" && c.Server.Selection != "ordered" {
		return errors.New("server.selection must be auto or ordered")
	}
	if c.Report.Interval < time.Second || c.Report.Interval > time.Minute {
		return errors.New("report.interval must be between 1s and 60s")
	}
	if !filepath.IsAbs(c.Plugins.Dir) || !filepath.IsAbs(c.Plugins.TrustFile) {
		return errors.New("plugins.dir and plugins.trust_file must be absolute paths")
	}
	return c.Deep.validate()
}

func (d *Deep) validate() error {
	f := &d.Files
	if f.Enabled && len(f.AllowPaths) == 0 {
		return errors.New("deep.files.allow_paths is empty")
	}
	for i, p := range f.AllowPaths {
		if !filepath.IsAbs(p) {
			return fmt.Errorf("deep.files.allow_paths: %q is not an absolute path", p)
		}
		f.AllowPaths[i] = filepath.Clean(p)
	}
	for i, p := range f.DenyPaths {
		if !filepath.IsAbs(p) {
			return fmt.Errorf("deep.files.deny_paths: %q is not an absolute path", p)
		}
		f.DenyPaths[i] = filepath.Clean(p)
	}
	if f.MaxEntries > maxFileEntries {
		return fmt.Errorf("deep.files.max_entries must be <= %d", maxFileEntries)
	}
	if d.Processes.MinInterval < minProcessInterval {
		return fmt.Errorf("deep.processes.min_interval must be >= %s", minProcessInterval)
	}
	return nil
}
