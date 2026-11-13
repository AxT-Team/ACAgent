package procmon

import (
	"errors"
	"path"
	"strings"
	"unicode/utf8"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const (
	maxPatternLen = 512
	maxUserLen    = 64
	maxNoteLen    = 200
)

// norm makes Windows and Unix paths comparable: forward slashes, and
// case-insensitive for drive-letter paths.
func norm(s string) string {
	s = strings.ReplaceAll(s, `\`, "/")
	if len(s) >= 2 && s[1] == ':' {
		s = strings.ToLower(s)
	}
	return s
}

// identity is what a whitelist entry matches: the executable path, or the
// process name when the path is not visible to the agent.
func identity(g *Group) string {
	if g.Exe != "" {
		return g.Exe
	}
	return g.Name
}

// groupKey identifies a program run by a user, across restarts.
func groupKey(g *Group) string {
	return identity(g) + "\n" + g.User
}

// matchRule reports whether a whitelist entry covers a process group.
// Patterns with a path separator match the executable path ("*" does not
// cross "/", a trailing "/**" matches a whole directory tree); patterns
// without one match the process name or the executable's file name.
func matchRule(r *store.ProcessRule, agentID string, g *Group) bool {
	if r.AgentID != "" && r.AgentID != agentID {
		return false
	}
	if r.User != "" && r.User != g.User {
		return false
	}
	pattern := norm(r.Pattern)
	if !strings.Contains(pattern, "/") {
		if ok, _ := path.Match(pattern, g.Name); ok {
			return true
		}
		if g.Exe == "" {
			return false
		}
		ok, _ := path.Match(pattern, path.Base(norm(g.Exe)))
		return ok
	}
	if g.Exe == "" {
		return false
	}
	target := norm(g.Exe)
	if prefix, ok := strings.CutSuffix(pattern, "/**"); ok {
		return strings.HasPrefix(target, prefix+"/")
	}
	ok, _ := path.Match(pattern, target)
	return ok
}

func allowed(rules []*store.ProcessRule, agentID string, g *Group) bool {
	for _, r := range rules {
		if matchRule(r, agentID, g) {
			return true
		}
	}
	return false
}

// literal escapes glob characters so an exact path can be used as a pattern.
func literal(s string) string {
	return strings.NewReplacer("*", "[*]", "?", "[?]", "[", "[[]").Replace(s)
}

// ruleFor builds the whitelist entry that exactly matches a process group.
func ruleFor(g *Group, agentID, source string) *store.ProcessRule {
	return &store.ProcessRule{AgentID: agentID, Pattern: literal(identity(g)), User: g.User, Source: source}
}

func inTempDir(exe string, dirs []string) bool {
	if exe == "" {
		return false
	}
	target := norm(exe)
	for _, d := range dirs {
		if sub, ok := strings.CutPrefix(d, "*"); ok {
			if strings.Contains(strings.ToLower(target), strings.ToLower(norm(sub))) {
				return true
			}
			continue
		}
		if strings.HasPrefix(target, norm(d)) {
			return true
		}
	}
	return false
}

// ValidateRule checks a whitelist entry from the API.
func ValidateRule(r *store.ProcessRule) error {
	r.Pattern = strings.TrimSpace(r.Pattern)
	r.User = strings.TrimSpace(r.User)
	r.Note = strings.TrimSpace(r.Note)
	if r.Pattern == "" || len(r.Pattern) > maxPatternLen || !utf8.ValidString(r.Pattern) || hasControl(r.Pattern) {
		return errors.New("匹配规则为 1–512 个字符")
	}
	if _, err := path.Match(norm(r.Pattern), ""); err != nil {
		return errors.New("匹配规则不是有效的通配符")
	}
	if len(r.User) > maxUserLen || hasControl(r.User) {
		return errors.New("用户名无效")
	}
	if len([]rune(r.Note)) > maxNoteLen || hasControl(r.Note) {
		return errors.New("备注最多 200 个字符")
	}
	if r.Source != "snapshot" {
		r.Source = "manual"
	}
	return nil
}
