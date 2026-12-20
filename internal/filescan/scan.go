package filescan

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode/utf8"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	DefaultMaxEntries = 200_000
	HardMaxEntries    = 2_000_000
	readBatch         = 256
	maxNameLen        = 256
)

// Options are the agent-local limits a scan runs under. The server cannot
// change them.
type Options struct {
	// Roots are cleaned absolute directories; a task path must lie inside one.
	Roots []string
	// Deny are cleaned absolute paths that are never scanned, even inside
	// a root.
	Deny       []string
	MaxEntries int
}

type Entry struct {
	Path  string
	Size  uint64
	MTime int64
}

type Result struct {
	OK         bool
	TotalBytes uint64
	FileCount  uint64
	DirCount   uint64
	Top        []Entry
	Truncated  bool
	Denied     uint32
	Duration   time.Duration
	Error      string
}

// Scan walks the task path inside the matching allowed root. Everything is
// opened through os.Root, so ".." and symlinks cannot reach outside it;
// symlinks found while walking are skipped, not followed, and the walk does
// not cross into other filesystems.
func Scan(ctx context.Context, t *pb.FileTask, opt Options) Result {
	started := time.Now()
	r := scan(ctx, t, opt)
	r.Duration = time.Since(started)
	return r
}

func scan(ctx context.Context, t *pb.FileTask, opt Options) Result {
	if err := Validate(t); err != nil {
		return Result{Error: ErrInvalid}
	}
	target := filepath.Clean(t.GetPath())
	if !filepath.IsAbs(target) {
		return Result{Error: ErrNotAllowed}
	}
	rootDir, rel, ok := FindRoot(opt.Roots, target)
	if !ok {
		return Result{Error: ErrNotAllowed}
	}

	for _, d := range opt.Deny {
		if _, in := within(d, target); in {
			return Result{Error: ErrNotAllowed}
		}
	}
	skip := map[string]bool{}
	for _, d := range opt.Deny {
		if r, in := within(target, d); in {
			skip[foldCase(r)] = true
		}
	}
	var names []string
	for _, e := range t.GetExclude() {
		if !strings.ContainsAny(e, `/\`) {
			names = append(names, e)
		} else if r, in := within(target, filepath.Clean(e)); in && r != "." {
			skip[foldCase(r)] = true
		}
	}

	root, err := os.OpenRoot(rootDir)
	if err != nil {
		return Result{Error: errorCode(err)}
	}
	defer root.Close()

	info, err := root.Stat(rel)
	if err != nil {
		return Result{Error: errorCode(err)}
	}

	ctx, cancel := context.WithTimeout(ctx, time.Duration(t.GetTimeoutS())*time.Second)
	defer cancel()

	w := walker{
		ctx:        ctx,
		root:       root,
		base:       rel,
		patterns:   t.GetPatterns(),
		exclude:    names,
		skip:       skip,
		topN:       int(t.GetTopN()),
		maxDepth:   int(t.GetMaxDepth()),
		maxEntries: opt.MaxEntries,
	}
	if w.maxDepth == 0 {
		w.maxDepth = MaxDepth
	}
	if w.maxEntries <= 0 {
		w.maxEntries = DefaultMaxEntries
	}
	w.maxEntries = min(w.maxEntries, HardMaxEntries)
	if age := t.GetMinAgeS(); age > 0 {
		w.cutoff = time.Now().Add(-time.Duration(age) * time.Second)
	}

	switch {
	case info.Mode().IsRegular():
		w.file(filepath.Base(target), info)
	case info.IsDir():
		w.dev, w.devOK = deviceOf(info)
		w.walk()
	default:
		return Result{Error: ErrNotDir}
	}
	w.res.OK = true
	return w.res
}

// FindRoot returns the most specific allowed root that contains target and
// the target path relative to it.
func FindRoot(roots []string, target string) (string, string, bool) {
	best, bestRel := "", ""
	for _, root := range roots {
		rel, ok := within(root, target)
		if ok && len(root) > len(best) {
			best, bestRel = root, rel
		}
	}
	return best, bestRel, best != ""
}

func within(root, target string) (string, bool) {
	if root == "" || !filepath.IsAbs(root) {
		return "", false
	}
	rel, err := filepath.Rel(root, target)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", false
	}
	return rel, true
}

type walker struct {
	ctx        context.Context
	root       *os.Root
	base       string
	patterns   []string
	exclude    []string        // name globs
	skip       map[string]bool // paths relative to the task path, case-folded
	cutoff     time.Time
	topN       int
	maxDepth   int
	maxEntries int
	dev        uint64
	devOK      bool

	visited int
	res     Result
}

type pending struct {
	rel   string // relative to the task path
	depth int
}

func (w *walker) walk() {
	stack := []pending{{rel: "", depth: 0}}
	for len(stack) > 0 {
		if w.ctx.Err() != nil {
			w.res.Truncated = true
			return
		}
		d := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		var stop bool
		stack, stop = w.dir(d, stack)
		if stop {
			w.res.Truncated = true
			return
		}
	}
}

// dir lists one directory in batches, so a directory with millions of
// entries never has to fit in memory at once.
func (w *walker) dir(d pending, stack []pending) ([]pending, bool) {
	f, err := w.root.Open(filepath.Join(w.base, d.rel))
	if err != nil {
		w.res.Denied++
		return stack, false
	}
	defer f.Close()

	for {
		entries, err := f.ReadDir(readBatch)
		for _, e := range entries {
			w.visited++
			if w.visited > w.maxEntries {
				return stack, true
			}
			if w.visited%readBatch == 0 && w.ctx.Err() != nil {
				return stack, true
			}
			rel := filepath.Join(d.rel, e.Name())
			if matchAny(w.exclude, e.Name()) || w.skip[foldCase(rel)] {
				continue
			}
			typ := e.Type()
			switch {
			case typ.IsDir():
				w.res.DirCount++
				if d.depth+1 >= w.maxDepth || !w.sameDevice(e) {
					continue
				}
				stack = append(stack, pending{rel: rel, depth: d.depth + 1})
			case typ.IsRegular():
				if !matchName(w.patterns, e.Name()) {
					continue
				}
				info, err := e.Info()
				if err != nil {
					continue
				}
				w.file(rel, info)
			}
			// symlinks, sockets, devices and other special files are ignored
		}
		if err != nil {
			if !errors.Is(err, io.EOF) {
				w.res.Denied++
			}
			return stack, false
		}
	}
}

func (w *walker) sameDevice(e fs.DirEntry) bool {
	if !w.devOK {
		return true
	}
	info, err := e.Info()
	if err != nil {
		return false
	}
	dev, ok := deviceOf(info)
	return !ok || dev == w.dev
}

func (w *walker) file(rel string, info fs.FileInfo) {
	if !w.cutoff.IsZero() && info.ModTime().After(w.cutoff) {
		return
	}
	size := uint64(max(info.Size(), 0))
	w.res.FileCount++
	w.res.TotalBytes += size
	if w.topN == 0 {
		return
	}
	top := w.res.Top
	if len(top) == w.topN && size <= top[len(top)-1].Size {
		return
	}
	entry := Entry{Path: CleanName(filepath.ToSlash(rel)), Size: size, MTime: info.ModTime().Unix()}
	i := len(top)
	for i > 0 && top[i-1].Size < size {
		i--
	}
	top = append(top, Entry{})
	copy(top[i+1:], top[i:])
	top[i] = entry
	if len(top) > w.topN {
		top = top[:w.topN]
	}
	w.res.Top = top
}

func matchName(patterns []string, name string) bool {
	return len(patterns) == 0 || matchAny(patterns, name)
}

func matchAny(patterns []string, name string) bool {
	if runtime.GOOS == "windows" {
		name = strings.ToLower(name)
	}
	for _, p := range patterns {
		if runtime.GOOS == "windows" {
			p = strings.ToLower(p)
		}
		if ok, _ := path.Match(p, name); ok {
			return true
		}
	}
	return false
}

func foldCase(p string) string {
	if runtime.GOOS == "windows" {
		return strings.ToLower(p)
	}
	return p
}

// CleanName makes a file name safe to put on the wire and show in the UI:
// valid UTF-8, no control characters, bounded length.
func CleanName(s string) string {
	s = strings.ToValidUTF8(s, "\uFFFD")
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return '?'
		}
		return r
	}, s)
	if len(s) > maxNameLen {
		cut := maxNameLen
		for cut > 0 && !utf8.RuneStart(s[cut]) {
			cut--
		}
		s = s[:cut] + "…"
	}
	return s
}

func errorCode(err error) string {
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return ErrNotFound
	case errors.Is(err, fs.ErrPermission):
		return ErrPermission
	case strings.Contains(err.Error(), "escapes"):
		// os.Root refused a symlink or path leading outside the root
		return ErrNotAllowed
	default:
		return ErrFailed
	}
}

// ToProto converts a result into its wire form.
func (r Result) ToProto(taskID string, ts time.Time) *pb.FileReport {
	out := &pb.FileReport{
		TaskId:      taskID,
		TsUnixMs:    ts.UnixMilli(),
		Ok:          r.OK,
		TotalBytes:  r.TotalBytes,
		FileCount:   r.FileCount,
		DirCount:    r.DirCount,
		Truncated:   r.Truncated,
		DeniedCount: r.Denied,
		DurationMs:  uint32(r.Duration.Milliseconds()),
		Error:       r.Error,
	}
	for _, e := range r.Top {
		out.TopFiles = append(out.TopFiles, &pb.FileEntry{Path: e.Path, Size: e.Size, MtimeUnix: e.MTime})
	}
	return out
}
