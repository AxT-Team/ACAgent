// Package i18n translates the server's Chinese messages into the other
// supported language. Messages are written in Chinese in the code; en-US.json
// maps each message, or its fmt format string, to English. The console uses
// the same catalog for API errors and stored alert messages.
package i18n

import (
	_ "embed"
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const (
	ZH = "zh-CN"
	EN = "en-US"
)

//go:embed en-US.json
var enJSON []byte

type template struct {
	re  *regexp.Regexp
	out string
}

var (
	en        map[string]string
	templates []template
	token     = regexp.MustCompile(`%%|%(?:\[\d+\])?[-+# 0]*\d*(?:\.\d+)?[sdqvfw]`)
)

func init() {
	if err := json.Unmarshal(enJSON, &en); err != nil {
		panic(err)
	}
	type scored struct {
		template
		literal int
	}
	var list []scored
	for key, out := range en {
		if !hasVerb(key) {
			continue
		}
		var b strings.Builder
		b.WriteString(`(?s)^`)
		literal := 0
		last := 0
		for _, loc := range token.FindAllStringIndex(key, -1) {
			lit := key[last:loc[0]]
			literal += len(lit)
			b.WriteString(regexp.QuoteMeta(lit))
			verb := key[loc[0]:loc[1]]
			switch {
			case verb == "%%":
				b.WriteString("%")
			case strings.HasSuffix(verb, "d"):
				b.WriteString(`(-?\d+)`)
			case strings.HasSuffix(verb, "f"):
				b.WriteString(`(-?[\d.]+)`)
			default:
				b.WriteString(`(.+?)`)
			}
			last = loc[1]
		}
		literal += len(key) - last
		b.WriteString(regexp.QuoteMeta(key[last:]))
		b.WriteString(`$`)
		list = append(list, scored{template{regexp.MustCompile(b.String()), out}, literal})
	}
	sort.SliceStable(list, func(i, j int) bool { return list[i].literal > list[j].literal })
	for _, s := range list {
		templates = append(templates, s.template)
	}
}

func hasVerb(s string) bool {
	for _, m := range token.FindAllString(s, -1) {
		if m != "%%" {
			return true
		}
	}
	return false
}

// Normalize returns a supported language, defaulting to Chinese.
func Normalize(lang string) string {
	if lang == EN {
		return EN
	}
	return ZH
}

// T translates msg into lang. Messages without a translation are returned
// unchanged, and the values filled into a format string are translated too.
func T(lang, msg string) string {
	if lang != EN || msg == "" {
		return msg
	}
	if out, ok := en[msg]; ok {
		return out
	}
	for _, t := range templates {
		m := t.re.FindStringSubmatch(msg)
		if m == nil {
			continue
		}
		next := 1
		return token.ReplaceAllStringFunc(t.out, func(verb string) string {
			if verb == "%%" {
				return "%"
			}
			i := next
			if strings.HasPrefix(verb, "%[") {
				i, _ = strconv.Atoi(verb[2:strings.IndexByte(verb, ']')])
			}
			next = i + 1
			if i < 1 || i >= len(m) {
				return verb
			}
			return T(lang, m[i])
		})
	}
	return msg
}
