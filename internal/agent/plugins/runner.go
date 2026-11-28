package plugins

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"

	"github.com/AxT-Team/ACAgent/internal/plugin"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	stderrTail      = 1 << 10
	daemonMinGap    = time.Second
	daemonMinBackof = 5 * time.Second
	daemonMaxBackof = 5 * time.Minute
)

// runner runs one trusted plugin until its context is cancelled.
type runner struct {
	id       string
	manifest plugin.Manifest
	dir      string // unpacked package, also the working directory
	dataDir  string
	config   string // path of the config file
	// configText is what the server sent, to notice changes
	configText string
	cancel     context.CancelFunc
	done       chan struct{}
	out        chan<- *pb.PluginReport
}

func (r *runner) command(ctx context.Context) (*exec.Cmd, error) {
	argv := r.manifest.CommandFor(runtime.GOOS, runtime.GOARCH)
	if len(argv) == 0 {
		return nil, fmt.Errorf("plugin has no command for %s/%s", runtime.GOOS, runtime.GOARCH)
	}
	bin := argv[0]
	if local := filepath.Join(r.dir, filepath.FromSlash(bin)); filepath.IsLocal(filepath.FromSlash(bin)) && isFile(local) {
		bin = local
	} else if found, err := exec.LookPath(bin); err == nil {
		bin = found
	} else {
		return nil, fmt.Errorf("%s: not in the package and not in PATH", argv[0])
	}
	cmd := exec.CommandContext(ctx, bin, argv[1:]...)
	cmd.Dir = r.dir
	cmd.Env = append(os.Environ(),
		"ACAGENT_PLUGIN_ID="+r.id,
		"ACAGENT_PLUGIN_NAME="+r.manifest.Name,
		"ACAGENT_PLUGIN_VERSION="+r.manifest.Version,
		"ACAGENT_PLUGIN_DIR="+r.dir,
		"ACAGENT_PLUGIN_DATA="+r.dataDir,
		"ACAGENT_PLUGIN_CONFIG="+r.config,
	)
	cmd.WaitDelay = 5 * time.Second
	ownGroup(cmd)
	return cmd, nil
}

func isFile(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.Mode().IsRegular()
}

func (r *runner) run(ctx context.Context) {
	defer close(r.done)
	if r.manifest.Mode == plugin.ModeDaemon {
		r.runDaemon(ctx)
		return
	}
	ticker := time.NewTicker(time.Duration(r.manifest.IntervalS) * time.Second)
	defer ticker.Stop()
	for {
		r.runOnce(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (r *runner) runOnce(ctx context.Context) {
	started := time.Now()
	ctx, cancel := context.WithTimeout(ctx, time.Duration(r.manifest.TimeoutS)*time.Second)
	defer cancel()
	cmd, err := r.command(ctx)
	if err != nil {
		r.report(ctx, started, nil, err)
		return
	}
	stdout := &capped{limit: plugin.MaxReportSize}
	stderr := &tail{limit: stderrTail}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	err = cmd.Run()
	switch {
	case ctx.Err() == context.DeadlineExceeded:
		err = fmt.Errorf("timed out after %ds", r.manifest.TimeoutS)
	case err != nil:
		err = fmt.Errorf("%w: %s", err, stderr.String())
	case stdout.over:
		err = fmt.Errorf("output is larger than %d KB", plugin.MaxReportSize>>10)
	}
	r.report(ctx, started, stdout.buf.Bytes(), err)
}

func (r *runner) runDaemon(ctx context.Context) {
	backoff := daemonMinBackof
	for ctx.Err() == nil {
		started := time.Now()
		err := r.daemonSession(ctx)
		if ctx.Err() != nil {
			return
		}
		if err == nil {
			err = errors.New("plugin exited")
		}
		r.report(ctx, started, nil, err)
		if time.Since(started) > time.Minute {
			backoff = daemonMinBackof
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, daemonMaxBackof)
	}
}

func (r *runner) daemonSession(ctx context.Context) error {
	cmd, err := r.command(ctx)
	if err != nil {
		return err
	}
	stderr := &tail{limit: stderrTail}
	cmd.Stderr = stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	br := bufio.NewReaderSize(stdout, 64<<10)
	var last time.Time
	for {
		line, tooLong, rerr := readLine(br, plugin.MaxReportSize)
		line = bytes.TrimSpace(line)
		if tooLong {
			r.report(ctx, time.Now(), nil, fmt.Errorf("output line is larger than %d KB", plugin.MaxReportSize>>10))
		} else if len(line) > 0 && time.Since(last) >= daemonMinGap {
			// a plugin that prints faster than once a second only has
			// its latest line per second forwarded
			last = time.Now()
			r.report(ctx, last, line, nil)
		}
		if rerr != nil {
			break
		}
	}
	if err := cmd.Wait(); err != nil {
		return fmt.Errorf("%w: %s", err, stderr.String())
	}
	return nil
}

// readLine reads one line of at most limit bytes; a longer line is skipped.
func readLine(br *bufio.Reader, limit int) (line []byte, tooLong bool, err error) {
	for {
		chunk, isPrefix, rerr := br.ReadLine()
		if !tooLong {
			if len(line)+len(chunk) > limit {
				tooLong, line = true, nil
			} else {
				line = append(line, chunk...)
			}
		}
		if rerr != nil || !isPrefix {
			return line, tooLong, rerr
		}
	}
}

func (r *runner) report(ctx context.Context, started time.Time, data []byte, err error) {
	rep := &pb.PluginReport{
		PluginId:   r.id,
		TsUnixMs:   time.Now().UnixMilli(),
		DurationMs: uint32(time.Since(started).Milliseconds()),
	}
	data = bytes.TrimSpace(data)
	if err == nil && !json.Valid(data) {
		err = errors.New("output is not a JSON document")
	}
	if err != nil {
		rep.Error = truncate(err.Error(), stderrTail)
	} else {
		rep.Ok, rep.Data = true, data
	}
	select {
	case r.out <- rep:
	case <-ctx.Done():
	}
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// capped keeps the first limit bytes written to it.
type capped struct {
	buf   bytes.Buffer
	limit int
	over  bool
}

func (c *capped) Write(p []byte) (int, error) {
	if room := c.limit - c.buf.Len(); len(p) > room {
		c.over = true
		c.buf.Write(p[:room])
	} else {
		c.buf.Write(p)
	}
	return len(p), nil
}

// tail keeps the last limit bytes written to it.
type tail struct {
	buf   []byte
	limit int
}

func (t *tail) Write(p []byte) (int, error) {
	t.buf = append(t.buf, p...)
	if len(t.buf) > t.limit {
		t.buf = t.buf[len(t.buf)-t.limit:]
	}
	return len(p), nil
}

func (t *tail) String() string {
	return string(bytes.TrimSpace(bytes.ToValidUTF8(t.buf, nil)))
}

var _ io.Writer = (*capped)(nil)
