package config

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestProbeDenyDefaults(t *testing.T) {
	dir := t.TempDir()
	load := func(body string) *Config {
		t.Helper()
		path := filepath.Join(dir, "c.yaml")
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		cfg, err := Load(path)
		if err != nil {
			t.Fatal(err)
		}
		return cfg
	}
	if got := load("listen: :1\n").Probes.DenyCIDRs; !slices.Equal(got, DefaultProbeDeny) {
		t.Errorf("unset: %v", got)
	}
	if got := load("probes:\n  deny_cidrs: []\n").Probes.DenyCIDRs; len(got) != 0 {
		t.Errorf("an explicit empty list must allow everything: %v", got)
	}
	if got := load("probes:\n  deny_cidrs: [10.0.0.0/8]\n").Probes.DenyCIDRs; !slices.Equal(got, []string{"10.0.0.0/8"}) {
		t.Errorf("custom: %v", got)
	}
}

func TestTrustedProxies(t *testing.T) {
	dir := t.TempDir()
	load := func(body string) (*Config, error) {
		path := filepath.Join(dir, "c.yaml")
		if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		return Load(path)
	}
	cfg, err := load("trusted_proxies: [10.1.0.0/16, 203.0.113.7, '2001:db8::/32']\n")
	if err != nil {
		t.Fatal(err)
	}
	for addr, want := range map[string]bool{
		"10.1.2.3": true, "10.1.2.3:4567": true, "::ffff:10.1.2.3": true, "203.0.113.7": true,
		"[2001:db8::1]:80": true, "10.2.0.1": false, "203.0.113.8": false, "127.0.0.1": false, "bogus": false,
	} {
		if got := cfg.TrustedProxy(addr); got != want {
			t.Errorf("TrustedProxy(%q) = %v, want %v", addr, got, want)
		}
	}

	if cfg, _ = load("listen: :1\n"); cfg.HasTrustedProxies() || cfg.TrustedProxy("127.0.0.1") {
		t.Error("no proxy may be trusted by default")
	}
	// the old switch keeps working for a proxy on the same host or LAN,
	// but no longer trusts callers from the internet
	cfg, _ = load("trust_proxy: true\n")
	if !cfg.TrustedProxy("127.0.0.1") || !cfg.TrustedProxy("172.17.0.1") || cfg.TrustedProxy("8.8.8.8") {
		t.Error("trust_proxy must mean loopback and private networks only")
	}
	if _, err := load("trusted_proxies: [not-an-ip]\n"); err == nil {
		t.Error("an invalid entry must be rejected")
	}
}

func TestEnvOverrides(t *testing.T) {
	path := filepath.Join(t.TempDir(), "c.yaml")
	if err := os.WriteFile(path, []byte("listen: \":8080\"\ndata_dir: /data\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("ACSERVER_LISTEN", ":3100")
	t.Setenv("ACSERVER_PUBLIC_URL", "https://probe.example.com")
	cfg, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Listen != ":3100" || cfg.DataDir != "/data" || cfg.PublicURL != "https://probe.example.com" {
		t.Errorf("got listen=%q data_dir=%q public_url=%q", cfg.Listen, cfg.DataDir, cfg.PublicURL)
	}
}
