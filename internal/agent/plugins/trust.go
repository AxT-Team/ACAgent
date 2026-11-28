package plugins

import (
	"bufio"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/AxT-Team/ACAgent/internal/plugin"
)

// Trusted is one line of the trust file.
type Trusted struct {
	ID      string
	Name    string
	Version string
	Added   string
}

// LoadTrust reads the trust file. A missing file trusts nothing.
//
// The file is only ever written by the "acagent plugin" commands, which an
// administrator runs on the host. The running agent reads it and has no
// code path that writes it; under the shipped systemd unit it cannot.
func LoadTrust(path string) ([]Trusted, error) {
	f, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var out []Trusted
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) == 0 || strings.HasPrefix(fields[0], "#") || !plugin.ValidID(fields[0]) {
			continue
		}
		t := Trusted{ID: fields[0]}
		if len(fields) > 1 {
			t.Name = fields[1]
		}
		if len(fields) > 2 {
			t.Version = fields[2]
		}
		if len(fields) > 3 {
			t.Added = fields[3]
		}
		out = append(out, t)
	}
	return out, sc.Err()
}

func trustedSet(path string) (map[string]bool, error) {
	list, err := LoadTrust(path)
	if err != nil {
		return nil, err
	}
	set := make(map[string]bool, len(list))
	for _, t := range list {
		set[t.ID] = true
	}
	return set, nil
}

// AddTrust records id as trusted.
func AddTrust(path string, t Trusted) error {
	list, err := LoadTrust(path)
	if err != nil {
		return err
	}
	for _, old := range list {
		if old.ID == t.ID {
			return nil
		}
	}
	if t.Added == "" {
		t.Added = time.Now().UTC().Format(time.RFC3339)
	}
	return saveTrust(path, append(list, t))
}

// RemoveTrust reports whether id was trusted.
func RemoveTrust(path, id string) (bool, error) {
	list, err := LoadTrust(path)
	if err != nil {
		return false, err
	}
	kept := list[:0]
	for _, t := range list {
		if t.ID != id {
			kept = append(kept, t)
		}
	}
	if len(kept) == len(list) {
		return false, nil
	}
	return true, saveTrust(path, kept)
}

func saveTrust(path string, list []Trusted) error {
	var b strings.Builder
	b.WriteString("# Plugins this host allows acagent to run. Managed by \"acagent plugin trust\".\n")
	for _, t := range list {
		fmt.Fprintf(&b, "%s %s %s %s\n", t.ID, orDash(t.Name), orDash(t.Version), orDash(t.Added))
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(b.String()), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return strings.Join(strings.Fields(s), "_")
}

// PackagePath is where the agent keeps the downloaded archive of a plugin.
func PackagePath(dir, id string) string {
	return filepath.Join(dir, "packages", id+".zip")
}

// Downloaded lists the IDs of the archives in dir.
func Downloaded(dir string) []string {
	entries, _ := os.ReadDir(filepath.Join(dir, "packages"))
	var out []string
	for _, e := range entries {
		if id, ok := strings.CutSuffix(e.Name(), ".zip"); ok && plugin.ValidID(id) {
			out = append(out, id)
		}
	}
	return out
}
