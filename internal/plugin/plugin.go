// Package plugin defines the plugin package format shared by acserver and
// acagent. A package is a zip archive with a plugin.json manifest at its
// root; its ID is the SHA-256 of the archive, so an ID always names exactly
// one set of files.
package plugin

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	ManifestName    = "plugin.json"
	MaxPackageSize  = 64 << 20
	MaxUnpackedSize = 256 << 20
	MaxFiles        = 2000
	MaxPageSize     = 2 << 20
	MaxConfigSize   = 16 << 10
	MaxReportSize   = 256 << 10
	MinIntervalS    = 5
	MaxIntervalS    = 86400

	ModeInterval = "interval"
	ModeDaemon   = "daemon"
)

// Manifest is the plugin.json file of a package.
type Manifest struct {
	Name        string `json:"name"`
	Title       string `json:"title"`
	Version     string `json:"version"`
	Description string `json:"description"`
	Author      string `json:"author"`
	Homepage    string `json:"homepage"`
	// Mode is "interval" (run the command every interval_s, one JSON
	// document on stdout per run) or "daemon" (keep the command running,
	// one JSON document per line of stdout).
	Mode      string `json:"mode"`
	IntervalS int    `json:"interval_s"`
	TimeoutS  int    `json:"timeout_s"`
	// Command maps a platform to the argv to run. Keys are tried in the
	// order "os/arch", "os", "*". A first element naming a file in the
	// package runs that file; anything else is looked up in PATH.
	Command map[string][]string `json:"command"`
	// Page is an optional HTML file shown as the plugin's page in the panel.
	Page string `json:"page"`
	// Permissions name the panel data the page may read through the
	// console, see Permissions. Nothing is readable until an administrator
	// grants them in the panel.
	Permissions []string `json:"permissions"`
}

// Permissions are the kinds of panel data a plugin page can ask to read.
// All of them are read-only; credentials, users, keys and settings have no
// permission and are never available to a plugin.
var Permissions = []string{"hosts", "metrics", "monitors", "alerts", "files", "processes", "groups"}

// PanelOnly reports whether the plugin has nothing to run on hosts: it is
// only a page in the panel.
func (m *Manifest) PanelOnly() bool { return len(m.Command) == 0 }

var (
	nameRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)
	idRE   = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

// ValidID reports whether id looks like a package ID.
func ValidID(id string) bool {
	return idRE.MatchString(id)
}

// ID returns the package ID of an archive.
func ID(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// FileID returns the package ID of an archive on disk.
func FileID(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (m *Manifest) validate() error {
	if !nameRE.MatchString(m.Name) {
		return errors.New("name must be 1-40 characters of a-z, 0-9 and -")
	}
	if m.Version == "" || len(m.Version) > 32 {
		return errors.New("version is required, at most 32 characters")
	}
	if m.Title == "" {
		m.Title = m.Name
	}
	if len(m.Title) > 64 || len(m.Description) > 1024 || len(m.Author) > 64 || len(m.Homepage) > 256 {
		return errors.New("title, description, author or homepage is too long")
	}
	if m.Homepage != "" && !strings.HasPrefix(m.Homepage, "https://") && !strings.HasPrefix(m.Homepage, "http://") {
		return errors.New("homepage must be an http(s) URL")
	}
	switch m.Mode {
	case "":
		m.Mode = ModeInterval
	case ModeInterval, ModeDaemon:
	default:
		return errors.New("mode must be interval or daemon")
	}
	if m.IntervalS == 0 {
		m.IntervalS = 60
	}
	if m.IntervalS < MinIntervalS || m.IntervalS > MaxIntervalS {
		return fmt.Errorf("interval_s must be between %d and %d", MinIntervalS, MaxIntervalS)
	}
	if m.TimeoutS == 0 {
		m.TimeoutS = min(m.IntervalS, 30)
	}
	if m.TimeoutS < 1 || m.TimeoutS > 600 {
		return errors.New("timeout_s must be between 1 and 600")
	}
	if len(m.Command) == 0 && m.Page == "" {
		return errors.New("a plugin needs a command, a page, or both")
	}
	for platform, argv := range m.Command {
		if len(argv) == 0 || argv[0] == "" {
			return fmt.Errorf("command for %q is empty", platform)
		}
	}
	if m.Page != "" && !localPath(m.Page) {
		return errors.New("page must be a file inside the package")
	}
	if len(m.Permissions) > 0 && m.Page == "" {
		return errors.New("permissions are for the plugin page, but the plugin has no page")
	}
	for i, perm := range m.Permissions {
		if !slices.Contains(Permissions, perm) || slices.Contains(m.Permissions[:i], perm) {
			return fmt.Errorf("unknown or repeated permission %q", perm)
		}
	}
	return nil
}

// CommandFor returns the argv for a platform, or nil when the plugin does
// not support it.
func (m *Manifest) CommandFor(goos, goarch string) []string {
	for _, key := range []string{goos + "/" + goarch, goos, "*"} {
		if argv := m.Command[key]; len(argv) > 0 {
			return argv
		}
	}
	return nil
}

// localPath reports whether name stays inside the directory it is joined to.
func localPath(name string) bool {
	return name != "" && !strings.Contains(name, `\`) && !path.IsAbs(name) && filepath.IsLocal(filepath.FromSlash(name))
}

// Package is an opened plugin archive.
type Package struct {
	ID       string
	Size     int64
	Manifest Manifest
	zip      *zip.Reader
}

// Open checks an archive and reads its manifest. Nothing is executed or
// written.
func Open(data []byte) (*Package, error) {
	if len(data) > MaxPackageSize {
		return nil, fmt.Errorf("package is larger than %d MB", MaxPackageSize>>20)
	}
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, errors.New("package is not a zip archive")
	}
	if len(zr.File) > MaxFiles {
		return nil, fmt.Errorf("package has more than %d files", MaxFiles)
	}
	var total uint64
	for _, f := range zr.File {
		if !localPath(strings.TrimSuffix(f.Name, "/")) {
			return nil, fmt.Errorf("package has an unsafe path: %q", f.Name)
		}
		if !f.FileInfo().IsDir() && !f.Mode().IsRegular() {
			return nil, fmt.Errorf("package has a link or special file: %q", f.Name)
		}
		total += f.UncompressedSize64
	}
	if total > MaxUnpackedSize {
		return nil, fmt.Errorf("package unpacks to more than %d MB", MaxUnpackedSize>>20)
	}
	p := &Package{ID: ID(data), Size: int64(len(data)), zip: zr}
	raw, err := p.ReadFile(ManifestName, 64<<10)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", ManifestName, err)
	}
	if err := json.Unmarshal(raw, &p.Manifest); err != nil {
		return nil, fmt.Errorf("%s: %w", ManifestName, err)
	}
	if err := p.Manifest.validate(); err != nil {
		return nil, fmt.Errorf("%s: %w", ManifestName, err)
	}
	if page := p.Manifest.Page; page != "" {
		if _, err := p.ReadFile(page, MaxPageSize); err != nil {
			return nil, fmt.Errorf("page: %w", err)
		}
	}
	return p, nil
}

// OpenFile is Open for an archive on disk.
func OpenFile(path string) (*Package, error) {
	st, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if st.Size() > MaxPackageSize {
		return nil, fmt.Errorf("package is larger than %d MB", MaxPackageSize>>20)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return Open(data)
}

// Files lists the regular files of the package.
func (p *Package) Files() []string {
	var out []string
	for _, f := range p.zip.File {
		if !f.FileInfo().IsDir() {
			out = append(out, f.Name)
		}
	}
	return out
}

// ReadFile returns one file of the package, at most limit bytes long.
func (p *Package) ReadFile(name string, limit int64) ([]byte, error) {
	for _, f := range p.zip.File {
		if f.Name != name || f.FileInfo().IsDir() {
			continue
		}
		if int64(f.UncompressedSize64) > limit {
			return nil, errors.New("file is too large")
		}
		rc, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer rc.Close()
		data, err := io.ReadAll(io.LimitReader(rc, limit+1))
		if err != nil {
			return nil, err
		}
		if int64(len(data)) > limit {
			return nil, errors.New("file is too large")
		}
		return data, nil
	}
	return nil, errors.New("file not found")
}

// Extract unpacks the package into dir, which must not exist yet. Every
// file is made executable by its owner so scripts and binaries can run
// whatever mode the archive recorded.
func (p *Package) Extract(dir string) error {
	tmp := dir + ".tmp"
	if err := os.RemoveAll(tmp); err != nil {
		return err
	}
	if err := os.MkdirAll(tmp, 0o700); err != nil {
		return err
	}
	root, err := os.OpenRoot(tmp)
	if err != nil {
		return err
	}
	err = p.extractTo(root)
	_ = root.Close()
	if err == nil {
		err = os.Rename(tmp, dir)
	}
	if err != nil {
		_ = os.RemoveAll(tmp)
	}
	return err
}

func (p *Package) extractTo(root *os.Root) error {
	var written int64
	for _, f := range p.zip.File {
		name := filepath.FromSlash(strings.TrimSuffix(f.Name, "/"))
		if f.FileInfo().IsDir() {
			if err := root.MkdirAll(name, 0o700); err != nil {
				return err
			}
			continue
		}
		if parent := filepath.Dir(name); parent != "." {
			if err := root.MkdirAll(parent, 0o700); err != nil {
				return err
			}
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o700)
		if err != nil {
			rc.Close()
			return err
		}
		// the declared sizes were checked in Open; this bounds what an
		// archive that lies about them can write
		n, err := io.Copy(out, io.LimitReader(rc, MaxUnpackedSize-written+1))
		rc.Close()
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
		if written += n; written > MaxUnpackedSize {
			return errors.New("package unpacks to more than the allowed size")
		}
	}
	return nil
}
