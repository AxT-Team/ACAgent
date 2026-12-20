package notify

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Field types understood by the web UI.
const (
	FieldText     = "text"
	FieldSecret   = "secret" // masked when read back, kept when the mask is sent back
	FieldNumber   = "number"
	FieldSelect   = "select"
	FieldTextarea = "textarea"
)

const (
	maxValueLen    = 1024
	maxTextareaLen = 4096
)

// Field is one setting of a channel type.
type Field struct {
	Key         string   `json:"key"`
	Label       string   `json:"label"`
	Type        string   `json:"type"`
	Required    bool     `json:"required,omitempty"`
	Placeholder string   `json:"placeholder,omitempty"`
	Hint        string   `json:"hint,omitempty"`
	Default     string   `json:"default,omitempty"`
	Options     []Option `json:"options,omitempty"`
	Full        bool     `json:"full,omitempty"` // takes a whole form row
	// Secret masks a non-secret-typed field, e.g. a textarea of headers.
	Secret bool `json:"secret,omitempty"`
}

type Option struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// Kind describes a channel type: how the web UI presents it and how a
// message is sent through it.
type Kind struct {
	Type        string  `json:"type"`
	Label       string  `json:"label"`
	Description string  `json:"description"`
	Icon        string  `json:"icon"`    // icon name in the web UI
	Summary     string  `json:"summary"` // setting shown next to the channel in lists
	Fields      []Field `json:"fields"`

	send  func(ctx context.Context, cfg map[string]string, title, body string) error
	check func(cfg map[string]string) error // optional extra validation
}

// Kinds returns every channel type in display order.
func Kinds() []Kind {
	out := make([]Kind, 0, len(kinds))
	for _, k := range kinds {
		out = append(out, *k)
	}
	return out
}

func lookup(channelType string) (*Kind, bool) {
	for _, k := range kinds {
		if k.Type == channelType {
			return k, true
		}
	}
	return nil, false
}

func Supported(channelType string) bool {
	_, ok := lookup(channelType)
	return ok
}

// SecretKeys lists the settings of a type that hold credentials.
func SecretKeys(channelType string) []string {
	k, ok := lookup(channelType)
	if !ok {
		return nil
	}
	var out []string
	for _, f := range k.Fields {
		if f.Type == FieldSecret || f.Secret {
			out = append(out, f.Key)
		}
	}
	return out
}

// Normalize returns the known settings of a channel, trimmed and with
// defaults applied, and checks required fields and option values. Unknown
// keys are dropped.
func Normalize(channelType string, cfg map[string]string) (map[string]string, error) {
	k, ok := lookup(channelType)
	if !ok {
		return nil, fmt.Errorf("unsupported channel type %q", channelType)
	}
	out := map[string]string{}
	for _, f := range k.Fields {
		v := cfg[f.Key]
		if f.Type != FieldSecret && f.Type != FieldTextarea {
			v = strings.TrimSpace(v)
		}
		if v == "" {
			v = f.Default
		}
		limit := maxValueLen
		if f.Type == FieldTextarea {
			limit = maxTextareaLen
		}
		switch {
		case !utf8.ValidString(v) || len(v) > limit:
			return nil, fmt.Errorf("%s 过长或包含无效字符", f.Label)
		case f.Type != FieldTextarea && strings.ContainsAny(v, "\r\n\x00"):
			return nil, fmt.Errorf("%s 不能包含换行", f.Label)
		case v == "" && f.Required:
			return nil, fmt.Errorf("请填写%s", f.Label)
		case v == "":
			continue
		case f.Type == FieldNumber:
			if _, err := strconv.ParseUint(v, 10, 32); err != nil {
				return nil, fmt.Errorf("%s 必须是正整数", f.Label)
			}
		case f.Type == FieldSelect:
			if !slices.ContainsFunc(f.Options, func(o Option) bool { return o.Value == v }) {
				return nil, fmt.Errorf("%s 的取值无效", f.Label)
			}
		}
		out[f.Key] = v
	}
	if k.check != nil {
		if err := k.check(out); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// checkHTTPURL accepts an absolute http or https URL.
func checkHTTPURL(label, raw string) error {
	if raw == "" {
		return nil
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("%s 必须是 http:// 或 https:// 开头的完整地址", label)
	}
	return nil
}

// safeError strips the request URL from a client error: webhook and bot
// URLs often embed tokens.
func safeError(prefix string, err error) error {
	var ue *url.Error
	if errors.As(err, &ue) {
		err = ue.Err
	}
	return fmt.Errorf("%s: %v", prefix, err)
}
