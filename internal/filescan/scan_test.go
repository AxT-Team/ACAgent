package filescan

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func task(path string) *pb.FileTask {
	return &pb.FileTask{Id: "1", IntervalS: 60, TimeoutS: 10, Path: path, TopN: 3}
}

func write(t *testing.T, path string, size int) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, size), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestValidate(t *testing.T) {
	bad := []*pb.FileTask{
		nil,
		{IntervalS: 10, TimeoutS: 10, Path: "/var/log"},
		{IntervalS: 60, TimeoutS: 0, Path: "/var/log"},
		{IntervalS: 60, TimeoutS: 61, Path: "/var/log"},
		{IntervalS: 60, TimeoutS: 10, Path: "var/log"},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log/../../etc"},
		{IntervalS: 60, TimeoutS: 10, Path: `C:\logs\..\Windows`},
		{IntervalS: 60, TimeoutS: 10, Path: "//server/share"},
		{IntervalS: 60, TimeoutS: 10, Path: `\\server\share`},
		{IntervalS: 60, TimeoutS: 10, Path: `\\?\C:\x`},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log\x00/x"},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", Patterns: []string{"../*"}},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", Patterns: []string{"a/b"}},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", Patterns: []string{"[unclosed"}},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", Patterns: make([]string, MaxPatterns+1)},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", TopN: MaxTopN + 1},
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", MaxDepth: MaxDepth + 1},
		{IntervalS: 60, TimeoutS: 10, Path: "/" + strings.Repeat("a", MaxPathLen)},
	}
	for i, tk := range bad {
		if err := Validate(tk); err == nil {
			t.Errorf("case %d: expected error for %v", i, tk)
		}
	}
	good := []*pb.FileTask{
		{IntervalS: 60, TimeoutS: 10, Path: "/var/log", Patterns: []string{"*.log", "*.log.[0-9]*"}},
		{IntervalS: 300, TimeoutS: 60, Path: `C:\ProgramData\logs`, TopN: 10, MaxDepth: 2},
		{IntervalS: 60, TimeoutS: 1, Path: "/var/log/..data"},
	}
	for i, tk := range good {
		if err := Validate(tk); err != nil {
			t.Errorf("case %d: unexpected error %v", i, err)
		}
	}
}

func TestFindRoot(t *testing.T) {
	base := t.TempDir()
	logs := filepath.Join(base, "log")
	nginx := filepath.Join(logs, "nginx")
	roots := []string{logs, nginx}

	if _, _, ok := FindRoot(roots, filepath.Join(base, "log2")); ok {
		t.Error("sibling with a common prefix must not match")
	}
	if _, _, ok := FindRoot(roots, base); ok {
		t.Error("parent of a root must not match")
	}
	root, rel, ok := FindRoot(roots, filepath.Join(nginx, "access"))
	if !ok || root != nginx || rel != "access" {
		t.Errorf("got %q %q %v, want most specific root", root, rel, ok)
	}
	if _, rel, ok := FindRoot(roots, logs); !ok || rel != "." {
		t.Errorf("root itself: got %q %v", rel, ok)
	}
}

func TestScanTotals(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "a.log"), 100)
	write(t, filepath.Join(root, "b.log"), 300)
	write(t, filepath.Join(root, "c.txt"), 50)
	write(t, filepath.Join(root, "sub", "d.log"), 200)
	write(t, filepath.Join(root, "sub", "deep", "e.log"), 400)

	opt := Options{Roots: []string{root}}
	r := Scan(context.Background(), task(root), opt)
	if !r.OK || r.TotalBytes != 1050 || r.FileCount != 5 || r.DirCount != 2 {
		t.Fatalf("unexpected result %+v", r)
	}
	if len(r.Top) != 3 || r.Top[0].Size != 400 || r.Top[0].Path != "sub/deep/e.log" || r.Top[2].Size != 200 {
		t.Fatalf("unexpected top %+v", r.Top)
	}

	tk := task(root)
	tk.Patterns = []string{"*.log"}
	tk.MaxDepth = 2
	r = Scan(context.Background(), tk, opt)
	if r.TotalBytes != 600 || r.FileCount != 3 {
		t.Fatalf("pattern + depth: %+v", r)
	}

	old := time.Now().Add(-48 * time.Hour)
	if err := os.Chtimes(filepath.Join(root, "a.log"), old, old); err != nil {
		t.Fatal(err)
	}
	tk = task(root)
	tk.MinAgeS = 86400
	r = Scan(context.Background(), tk, opt)
	if r.FileCount != 1 || r.TotalBytes != 100 {
		t.Fatalf("min age: %+v", r)
	}

	r = Scan(context.Background(), task(filepath.Join(root, "b.log")), opt)
	if !r.OK || r.FileCount != 1 || r.TotalBytes != 300 {
		t.Fatalf("single file: %+v", r)
	}
}

func TestScanLimits(t *testing.T) {
	root := t.TempDir()
	for i := range 50 {
		write(t, filepath.Join(root, "f"+string(rune('a'+i%26))+string(rune('a'+i/26))), 1)
	}
	r := Scan(context.Background(), task(root), Options{Roots: []string{root}, MaxEntries: 10})
	if !r.OK || !r.Truncated || r.FileCount > 10 {
		t.Fatalf("expected truncated scan, got %+v", r)
	}
}

func TestScanConfinement(t *testing.T) {
	base := t.TempDir()
	allowed := filepath.Join(base, "allowed")
	secret := filepath.Join(base, "secret")
	write(t, filepath.Join(allowed, "ok.log"), 10)
	write(t, filepath.Join(secret, "key"), 999)
	opt := Options{Roots: []string{allowed}}

	if r := Scan(context.Background(), task(secret), opt); r.OK || r.Error != ErrNotAllowed {
		t.Fatalf("outside root: %+v", r)
	}
	if r := Scan(context.Background(), task(filepath.Join(allowed, "missing")), opt); r.OK || r.Error != ErrNotFound {
		t.Fatalf("missing: %+v", r)
	}
	if r := Scan(context.Background(), task(allowed), Options{}); r.OK || r.Error != ErrNotAllowed {
		t.Fatalf("no roots configured: %+v", r)
	}

	link := filepath.Join(allowed, "escape")
	if err := os.Symlink(secret, link); err != nil {
		if runtime.GOOS == "windows" {
			t.Skip("symlinks need extra privileges on Windows")
		}
		t.Fatal(err)
	}
	if r := Scan(context.Background(), task(link), opt); r.OK || r.Error != ErrNotAllowed {
		t.Fatalf("symlink leaving the root must be refused: %+v", r)
	}
	if r := Scan(context.Background(), task(filepath.Join(link, "key")), opt); r.OK {
		t.Fatalf("path through a symlink leaving the root must be refused: %+v", r)
	}
	r := Scan(context.Background(), task(allowed), opt)
	if !r.OK || r.FileCount != 1 || r.TotalBytes != 10 {
		t.Fatalf("symlinks inside the walk must not be followed: %+v", r)
	}
}

func TestCleanName(t *testing.T) {
	if got := CleanName("a\nb\x00c"); got != "a?b?c" {
		t.Errorf("control characters: %q", got)
	}
	if got := CleanName("bad\xffname"); !strings.Contains(got, "\uFFFD") {
		t.Errorf("invalid utf-8 not replaced: %q", got)
	}
	long := CleanName(strings.Repeat("日", 200))
	if len(long) > maxNameLen+len("…") {
		t.Errorf("not truncated: %d bytes", len(long))
	}
}

func TestScanExclude(t *testing.T) {
	dir := t.TempDir()
	write(t, filepath.Join(dir, "a.log"), 10)
	write(t, filepath.Join(dir, "b.tmp"), 20)
	write(t, filepath.Join(dir, "cache", "c.log"), 40)
	write(t, filepath.Join(dir, "keep", "node_modules", "d.js"), 80)
	write(t, filepath.Join(dir, "keep", "e.log"), 160)
	write(t, filepath.Join(dir, "secret", "f.key"), 320)

	tk := task(dir)
	tk.Exclude = []string{"*.tmp", "node_modules", filepath.Join(dir, "cache")}
	opt := Options{Roots: []string{dir}, Deny: []string{filepath.Join(dir, "secret")}}
	r := Scan(context.Background(), tk, opt)
	if !r.OK || r.TotalBytes != 170 || r.FileCount != 2 {
		t.Fatalf("got ok=%v bytes=%d files=%d err=%s", r.OK, r.TotalBytes, r.FileCount, r.Error)
	}
	for _, e := range r.Top {
		if strings.Contains(e.Path, "secret") || strings.Contains(e.Path, "node_modules") {
			t.Fatalf("excluded file reported: %s", e.Path)
		}
	}

	// a denied path cannot be scanned at all, nor anything below it
	for _, p := range []string{filepath.Join(dir, "secret"), filepath.Join(dir, "secret", "f.key")} {
		if r := Scan(context.Background(), task(p), opt); r.Error != ErrNotAllowed {
			t.Fatalf("%s: got %q, want %q", p, r.Error, ErrNotAllowed)
		}
	}
	// denying a parent of the root closes the whole root
	opt.Deny = []string{filepath.Dir(dir)}
	if r := Scan(context.Background(), task(dir), opt); r.Error != ErrNotAllowed {
		t.Fatalf("got %q, want %q", r.Error, ErrNotAllowed)
	}
}

func TestValidateExclude(t *testing.T) {
	good := [][2]string{
		{"/var/log", "*.gz"},
		{"/var/log", "node_modules"},
		{"/var/log", "/var/log/journal"},
		{"/", "/proc"},
		{`C:\logs`, `c:\Logs\old`},
	}
	for _, c := range good {
		if err := ValidateExclude(c[0], c[1]); err != nil {
			t.Errorf("ValidateExclude(%q, %q) = %v", c[0], c[1], err)
		}
	}
	bad := [][2]string{
		{"/var/log", ""},
		{"/var/log", "/var/log"},
		{"/var/log", "/var/log2/x"},
		{"/var/log", "/etc"},
		{"/var/log", "var/log/x"},
		{"/var/log", "/var/log/../etc"},
		{"/var/log", "[x"},
	}
	for _, c := range bad {
		if err := ValidateExclude(c[0], c[1]); err == nil {
			t.Errorf("ValidateExclude(%q, %q) accepted", c[0], c[1])
		}
	}
	tk := task("/var/log")
	for range MaxExcludes + 1 {
		tk.Exclude = append(tk.Exclude, "*.gz")
	}
	if Validate(tk) == nil {
		t.Error("too many excludes accepted")
	}
}
