package plugin

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// testZip builds an archive from name/content pairs.
func testZip(t *testing.T, files ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for i := 0; i < len(files); i += 2 {
		w, err := zw.Create(files[i])
		if err != nil {
			t.Fatal(err)
		}
		_, _ = w.Write([]byte(files[i+1]))
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const manifest = `{"name":"demo","version":"1.0.0","command":{"*":["sh","run.sh"]},"page":"page.html"}`

func TestOpenAndExtract(t *testing.T) {
	data := testZip(t, ManifestName, manifest, "run.sh", "echo {}", "page.html", "<p>hi</p>", "lib/a.txt", "a")
	pkg, err := Open(data)
	if err != nil {
		t.Fatal(err)
	}
	if pkg.ID != ID(data) || !ValidID(pkg.ID) {
		t.Fatalf("id = %q", pkg.ID)
	}
	m := pkg.Manifest
	if m.Title != "demo" || m.Mode != ModeInterval || m.IntervalS != 60 || m.TimeoutS != 30 {
		t.Fatalf("defaults not applied: %+v", m)
	}
	if got := m.CommandFor("linux", "amd64"); len(got) != 2 || got[0] != "sh" {
		t.Fatalf("command = %v", got)
	}
	dir := filepath.Join(t.TempDir(), "out")
	if err := pkg.Extract(dir); err != nil {
		t.Fatal(err)
	}
	if got, err := os.ReadFile(filepath.Join(dir, "lib", "a.txt")); err != nil || string(got) != "a" {
		t.Fatalf("extracted file: %q %v", got, err)
	}
	// a changed byte is a different plugin
	if ID(append(append([]byte{}, data...), 0)) == pkg.ID {
		t.Fatal("id does not depend on content")
	}
}

func TestOpenRejects(t *testing.T) {
	cases := map[string][]byte{
		"not a zip":              []byte("hello"),
		"no manifest":            testZip(t, "run.sh", "x"),
		"path escape":            testZip(t, ManifestName, manifest, "page.html", "", "../evil", "x"),
		"absolute path":          testZip(t, ManifestName, manifest, "page.html", "", "/etc/evil", "x"),
		"missing page":           testZip(t, ManifestName, manifest),
		"bad name":               testZip(t, ManifestName, `{"name":"Bad Name","version":"1","command":{"*":["x"]}}`),
		"nothing to run or show": testZip(t, ManifestName, `{"name":"demo","version":"1"}`),
		"unknown permission":     testZip(t, ManifestName, `{"name":"demo","version":"1","page":"p.html","permissions":["users"]}`, "p.html", ""),
		"repeated permission":    testZip(t, ManifestName, `{"name":"demo","version":"1","page":"p.html","permissions":["hosts","hosts"]}`, "p.html", ""),
		"permission, no page":    testZip(t, ManifestName, `{"name":"demo","version":"1","command":{"*":["x"]},"permissions":["hosts"]}`),
		"bad mode":               testZip(t, ManifestName, `{"name":"demo","version":"1","mode":"x","command":{"*":["x"]}}`),
		"interval too low":       testZip(t, ManifestName, `{"name":"demo","version":"1","interval_s":1,"command":{"*":["x"]}}`),
		"page escape":            testZip(t, ManifestName, strings.Replace(manifest, "page.html", "../page.html", 1)),
	}
	for name, data := range cases {
		if _, err := Open(data); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestPanelOnlyPlugin(t *testing.T) {
	pkg, err := Open(testZip(t, ManifestName, `{"name":"report","version":"1","page":"p.html","permissions":["hosts","metrics"]}`, "p.html", ""))
	if err != nil {
		t.Fatal(err)
	}
	if m := pkg.Manifest; !m.PanelOnly() || len(m.Permissions) != 2 || m.CommandFor("linux", "amd64") != nil {
		t.Fatalf("manifest = %+v", m)
	}
}
