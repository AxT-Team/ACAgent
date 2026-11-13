// Package config loads the acserver configuration file.
package config

import (
	"errors"
	"fmt"
	"os"
	"time"

	"gopkg.in/yaml.v3"
)

type Config struct {
	Listen     string `yaml:"listen"`
	DataDir    string `yaml:"data_dir"`
	PublicURL  string `yaml:"public_url"`
	TrustProxy bool   `yaml:"trust_proxy"`
	// Extra browser origins (host patterns, e.g. "*.example.com") allowed
	// for write requests and the live WebSocket, for use behind proxies
	// that rewrite the Host header.
	AllowedOrigins []string  `yaml:"allowed_origins"`
	Admin          Admin     `yaml:"admin"`
	Agent          Agent     `yaml:"agent"`
	Retention      Retention `yaml:"retention"`
}

type Admin struct {
	Username string `yaml:"username"`
	Password string `yaml:"password"`
}

type Agent struct {
	ReportIntervalS uint32        `yaml:"report_interval_s"`
	OfflineAfter    time.Duration `yaml:"offline_after"`
}

type Retention struct {
	Raw     time.Duration `yaml:"raw"`
	Minute  time.Duration `yaml:"minute"`
	Results time.Duration `yaml:"results"`
	Files   time.Duration `yaml:"files"`
	Events  time.Duration `yaml:"events"`
}

func Default() *Config {
	cfg := &Config{}
	cfg.applyDefaults()
	return cfg
}

func Load(path string) (*Config, error) {
	cfg := &Config{}
	data, err := os.ReadFile(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
	} else if err := yaml.Unmarshal(data, cfg); err != nil {
		return nil, fmt.Errorf("parse config: %w", err)
	}
	cfg.applyDefaults()
	return cfg, nil
}

func (c *Config) applyDefaults() {
	if c.Listen == "" {
		c.Listen = ":8080"
	}
	if c.DataDir == "" {
		c.DataDir = "./data"
	}
	if c.Admin.Username == "" {
		c.Admin.Username = "admin"
	}
	if c.Agent.ReportIntervalS == 0 {
		c.Agent.ReportIntervalS = 5
	}
	if c.Agent.OfflineAfter <= 0 {
		c.Agent.OfflineAfter = 30 * time.Second
	}
	if c.Retention.Raw <= 0 {
		c.Retention.Raw = 24 * time.Hour
	}
	if c.Retention.Minute <= 0 {
		c.Retention.Minute = 14 * 24 * time.Hour
	}
	if c.Retention.Results <= 0 {
		c.Retention.Results = 90 * 24 * time.Hour
	}
	if c.Retention.Files <= 0 {
		c.Retention.Files = 30 * 24 * time.Hour
	}
	if c.Retention.Events <= 0 {
		c.Retention.Events = 180 * 24 * time.Hour
	}
}
