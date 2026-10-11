// Package config loads the local acagent configuration file.
package config

import (
	"errors"
	"fmt"
	"os"
	"time"

	"gopkg.in/yaml.v3"
)

type Config struct {
	Server  Server  `yaml:"server"`
	Report  Report  `yaml:"report"`
	Collect Collect `yaml:"collect"`
	Probes  Probes  `yaml:"probes"`
	Buffer  Buffer  `yaml:"buffer"`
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
	return nil
}
