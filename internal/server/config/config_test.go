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
