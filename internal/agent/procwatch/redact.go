package procwatch

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

var (
	urlUserinfo = regexp.MustCompile(`([A-Za-z][A-Za-z0-9+.-]*://[^/\s:@]*):[^/\s@]*@`)
	camelCase   = regexp.MustCompile(`([a-z0-9])([A-Z])`)
	nonWord     = regexp.MustCompile(`[^a-z0-9]+`)
)

// sensitiveWords are matched against whole words of an option name, so
// "--db-password" and "dbPassword" match but "--bypasscsp" does not.
var sensitiveWords = map[string]bool{
	"pass": true, "password": true, "passwd": true, "passphrase": true, "pwd": true,
	"secret": true, "token": true, "auth": true, "authorization": true,
	"credential": true, "credentials": true, "cookie": true, "session": true, "sessionid": true,
	"signature": true, "apikey": true, "accesskey": true, "secretkey": true, "privatekey": true,
}

var sensitiveSuffixes = []string{"password", "passwd", "secret", "token", "apikey"}

const masked = "***"

func sensitiveKey(key string) bool {
	words := nonWord.Split(strings.ToLower(camelCase.ReplaceAllString(key, "${1}_${2}")), -1)
	for i, w := range words {
		if sensitiveWords[w] {
			return true
		}
		if i > 0 && sensitiveWords[words[i-1]+w] {
			return true
		}
		for _, suffix := range sensitiveSuffixes {
			if len(w) > len(suffix) && strings.HasSuffix(w, suffix) {
				return true
			}
		}
	}
	return false
}

// Redact joins a command line, hiding values that look like credentials:
// --password=x, --token x, PASSWORD=x and user:pass@ in URLs. It is a best
// effort; command lines are only reported when include_cmdline is enabled.
func Redact(args []string) string {
	out := make([]string, 0, len(args))
	hideNext := false
	for _, a := range args {
		if hideNext {
			hideNext = false
			if !strings.HasPrefix(a, "-") {
				out = append(out, masked)
				continue
			}
		}
		key, _, hasValue := strings.Cut(a, "=")
		switch {
		case hasValue && sensitiveKey(key):
			out = append(out, key+"="+masked)
		case strings.HasPrefix(a, "-") && sensitiveKey(a):
			out = append(out, a)
			hideNext = true
		default:
			out = append(out, urlUserinfo.ReplaceAllString(a, "$1:"+masked+"@"))
		}
	}
	return strings.Join(out, " ")
}

// clean makes a string safe for the wire and the UI: valid UTF-8, no
// control characters, bounded length.
func clean(s string, limit int) string {
	s = strings.ToValidUTF8(s, "\uFFFD")
	s = strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return ' '
		}
		return r
	}, s)
	if len(s) > limit {
		cut := limit
		for cut > 0 && !utf8.RuneStart(s[cut]) {
			cut--
		}
		s = s[:cut] + "…"
	}
	return s
}
