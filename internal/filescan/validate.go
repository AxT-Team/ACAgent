// Package filescan measures the size and number of files under a directory
// for acagent. It only reads metadata (readdir / lstat); it never opens file
// contents, never writes, and never follows symlinks out of the directories
// the agent allows locally. acserver uses Validate before saving a watch.
package filescan

import (
	"errors"
	"fmt"
	"path"
	"strings"
	"unicode/utf8"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	MinIntervalS  = 60
	MaxIntervalS  = 86400
	MaxTimeoutS   = 60
	MaxPathLen    = 1024
	MaxPatterns   = 8
	MaxPatternLen = 128
	MaxExcludes   = 16
	MaxDepth      = 64
	MaxTopN       = 10
	MaxMinAgeS    = 10 * 365 * 86400
)

// Error codes reported to the server. They are fixed strings so a report
// never carries arbitrary system error text.
const (
	ErrRejected   = "rejected_by_agent"
	ErrNotAllowed = "path_not_allowed"
	ErrNotFound   = "not_found"
	ErrPermission = "permission_denied"
	ErrNotDir     = "unsupported_file_type"
	ErrFailed     = "scan_failed"
	ErrInvalid    = "invalid_task"
)

// Validate checks a task's parameters. The agent additionally confines the
// path to its local allow list.
func Validate(t *pb.FileTask) error {
	if t == nil {
		return errors.New("nil task")
	}
	if t.GetIntervalS() < MinIntervalS || t.GetIntervalS() > MaxIntervalS {
		return fmt.Errorf("interval must be %d..%ds", MinIntervalS, MaxIntervalS)
	}
	if t.GetTimeoutS() < 1 || t.GetTimeoutS() > MaxTimeoutS {
		return fmt.Errorf("timeout must be 1..%ds", MaxTimeoutS)
	}
	if err := ValidatePath(t.GetPath()); err != nil {
		return err
	}
	if len(t.GetPatterns()) > MaxPatterns {
		return fmt.Errorf("at most %d patterns", MaxPatterns)
	}
	for _, p := range t.GetPatterns() {
		if err := ValidatePattern(p); err != nil {
			return err
		}
	}
	if len(t.GetExclude()) > MaxExcludes {
		return fmt.Errorf("at most %d excludes", MaxExcludes)
	}
	for _, e := range t.GetExclude() {
		if err := ValidateExclude(t.GetPath(), e); err != nil {
			return err
		}
	}
	if t.GetMaxDepth() > MaxDepth {
		return fmt.Errorf("max depth must be <= %d", MaxDepth)
	}
	if t.GetTopN() > MaxTopN {
		return fmt.Errorf("top must be <= %d", MaxTopN)
	}
	if t.GetMinAgeS() > MaxMinAgeS {
		return errors.New("min age too large")
	}
	return nil
}

// ValidatePath accepts absolute local paths only: "/..." or "C:\...". UNC
// and device paths (\\server\share, \\?\) are rejected so a Windows agent is
// never made to authenticate against a remote share.
func ValidatePath(p string) error {
	if p == "" || len(p) > MaxPathLen {
		return fmt.Errorf("path must be 1..%d bytes", MaxPathLen)
	}
	if !utf8.ValidString(p) || hasControl(p) {
		return errors.New("path contains invalid characters")
	}
	if !isAbs(p) {
		return errors.New("path must be absolute")
	}
	for _, elem := range strings.FieldsFunc(p, isSep) {
		if elem == ".." {
			return errors.New("path must not contain ..")
		}
	}
	return nil
}

// ValidatePattern accepts a glob matched against file names only.
func ValidatePattern(p string) error {
	if p == "" || len(p) > MaxPatternLen {
		return fmt.Errorf("pattern must be 1..%d bytes", MaxPatternLen)
	}
	if !utf8.ValidString(p) || hasControl(p) || strings.ContainsAny(p, `/\`) {
		return fmt.Errorf("pattern %q must be a file name glob without path separators", p)
	}
	if _, err := path.Match(p, ""); err != nil {
		return fmt.Errorf("invalid pattern %q", p)
	}
	return nil
}

// ValidateExclude accepts a file or directory name glob, or an absolute path
// below base.
func ValidateExclude(base, e string) error {
	if !strings.ContainsAny(e, `/\`) {
		return ValidatePattern(e)
	}
	if err := ValidatePath(e); err != nil {
		return fmt.Errorf("exclude %q: %w", e, err)
	}
	b, x := slashPath(base), slashPath(e)
	if !strings.HasPrefix(x, strings.TrimSuffix(b, "/")+"/") || x == b {
		return fmt.Errorf("exclude %q is not inside %s", e, base)
	}
	return nil
}

// slashPath compares paths of any agent OS: forward slashes, no trailing
// slash, drive letters and Windows paths case-folded.
func slashPath(p string) string {
	if !strings.HasPrefix(p, "/") {
		p = strings.ToLower(strings.ReplaceAll(p, `\`, "/"))
	}
	for strings.Contains(p, "//") {
		p = strings.ReplaceAll(p, "//", "/")
	}
	if len(p) > 1 && !strings.HasSuffix(p, ":/") {
		p = strings.TrimSuffix(p, "/")
	}
	return p
}

func isAbs(p string) bool {
	if strings.HasPrefix(p, "/") {
		return !strings.HasPrefix(p, "//")
	}
	return len(p) >= 3 && isLetter(p[0]) && p[1] == ':' && (p[2] == '\\' || p[2] == '/')
}

func isLetter(c byte) bool {
	return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
}

func isSep(r rune) bool {
	return r == '/' || r == '\\'
}

func hasControl(s string) bool {
	for _, r := range s {
		if r < 0x20 || r == 0x7f {
			return true
		}
	}
	return false
}
