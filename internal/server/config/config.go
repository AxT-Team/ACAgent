// Package config loads the acserver configuration file.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"time"

	"gopkg.in/yaml.v3"
)

type Config struct {
	Listen    string `yaml:"listen"`
	DataDir   string `yaml:"data_dir"`
	PublicURL string `yaml:"public_url"`
	// TrustedProxies are the addresses or networks of the reverse proxies
	// and CDN edges in front of the server. Forwarding headers are only
	// read on requests that arrive from one of them.
	TrustedProxies []string `yaml:"trusted_proxies"`
	// TrustProxy is the old switch. It now stands for LegacyTrustedProxies
	// instead of trusting every caller.
	TrustProxy bool `yaml:"trust_proxy"`
	// Extra browser origins (host patterns, e.g. "*.example.com") allowed
	// for write requests and the live WebSocket, for use behind proxies
	// that rewrite the Host header.
	AllowedOrigins []string  `yaml:"allowed_origins"`
	Admin          Admin     `yaml:"admin"`
	Agent          Agent     `yaml:"agent"`
	Probes         Probes    `yaml:"probes"`
	Retention      Retention `yaml:"retention"`

	proxies []netip.Prefix
}

// Probes restricts monitors executed by the server itself.
type Probes struct {
	// DenyCIDRs are networks server-run monitors may not reach. When unset
	// it blocks cloud metadata services, whose credentials a hijacked
	// administrator account could otherwise probe for; an explicit empty
	// list allows everything.
	DenyCIDRs []string `yaml:"deny_cidrs"`
}

// DefaultProbeDeny covers the instance metadata services of the common
// clouds: 169.254.169.254 (AWS, GCP, Azure, Huawei, Oracle), 169.254.170.2
// (AWS ECS), 169.254.0.23 (Tencent), 100.100.100.200 (Alibaba) and AWS's
// IPv6 endpoint. Other link-local addresses, such as the AWS VPC resolver,
// stay usable.
var DefaultProbeDeny = []string{
	"169.254.169.254/32", "169.254.170.2/32", "169.254.0.23/32", "100.100.100.200/32", "fd00:ec2::254/128",
}

// LegacyTrustedProxies is what trust_proxy: true means when trusted_proxies
// is not set: a proxy on the same host or on a private network.
var LegacyTrustedProxies = []string{
	"127.0.0.0/8", "::1/128", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7",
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
	cfg.applyEnv()
	cfg.applyDefaults()
	if err := cfg.setTrustedProxies(); err != nil {
		return nil, err
	}
	return cfg, nil
}

// applyEnv lets ACSERVER_LISTEN, ACSERVER_DATA_DIR and ACSERVER_PUBLIC_URL
// override the file, so a container can change them without its own config.
func (c *Config) applyEnv() {
	for name, field := range map[string]*string{
		"ACSERVER_LISTEN":     &c.Listen,
		"ACSERVER_DATA_DIR":   &c.DataDir,
		"ACSERVER_PUBLIC_URL": &c.PublicURL,
	} {
		if v := os.Getenv(name); v != "" {
			*field = v
		}
	}
}

func (c *Config) setTrustedProxies() error {
	list := c.TrustedProxies
	if len(list) == 0 && c.TrustProxy {
		list = LegacyTrustedProxies
	}
	c.proxies = nil
	for _, raw := range list {
		p, err := netip.ParsePrefix(raw)
		if err != nil {
			addr, addrErr := netip.ParseAddr(raw)
			if addrErr != nil {
				return fmt.Errorf("trusted_proxies: %q is not an address or CIDR", raw)
			}
			p = netip.PrefixFrom(addr, addr.BitLen())
		}
		c.proxies = append(c.proxies, p.Masked())
	}
	return nil
}

// HasTrustedProxies reports whether any proxy is trusted.
func (c *Config) HasTrustedProxies() bool {
	return len(c.proxies) > 0
}

// TrustedProxy reports whether addr, an IP with or without a port, belongs
// to a trusted proxy.
func (c *Config) TrustedProxy(addr string) bool {
	if len(c.proxies) == 0 {
		return false
	}
	if host, _, err := net.SplitHostPort(addr); err == nil {
		addr = host
	}
	ip, err := netip.ParseAddr(addr)
	if err != nil {
		return false
	}
	ip = ip.Unmap().WithZone("")
	for _, p := range c.proxies {
		if p.Contains(ip) {
			return true
		}
	}
	return false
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
	if c.Probes.DenyCIDRs == nil {
		c.Probes.DenyCIDRs = DefaultProbeDeny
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
