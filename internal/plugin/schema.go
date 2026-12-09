package plugin

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// Field types of a config_schema.
const (
	FieldString     = "string"      // one line of text
	FieldText       = "text"        // several lines of text
	FieldSecret     = "secret"      // text the panel never shows again
	FieldNumber     = "number"      // any number
	FieldInteger    = "integer"     // a whole number
	FieldBoolean    = "boolean"     // a switch
	FieldSelect     = "select"      // one of options
	FieldStringList = "string_list" // a list of strings
	FieldList       = "list"        // a list of objects, each described by fields
)

// SecretMask stands for a stored secret in what the panel shows. A value
// that starts with it is replaced by the stored secret it names when the
// config is saved again.
const SecretMask = "********"

const (
	maxFields     = 64
	maxOptions    = 64
	maxListItems  = 100
	maxStringLen  = 2048
	maxTextLen    = 8192
	maxLabelLen   = 120
	maxHelpLen    = 500
	defaultMaxLen = 20
)

var keyRE = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)

// Text is a display string: either one string, or one per language
// ({"zh-CN": "...", "en-US": "..."}).
type Text map[string]string

func (t *Text) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		*t = Text{"": s}
		return nil
	}
	var m map[string]string
	if err := json.Unmarshal(b, &m); err != nil {
		return errors.New("must be a string or an object of language to string")
	}
	*t = m
	return nil
}

func (t Text) tooLong(n int) bool {
	for _, s := range t {
		if len(s) > n {
			return true
		}
	}
	return false
}

// ConfigSchema describes the config a plugin takes, so the panel can show
// a form for it. Plugins without one get a JSON editor.
type ConfigSchema struct {
	Fields []ConfigField `json:"fields"`
}

type ConfigField struct {
	Key         string          `json:"key"`
	Type        string          `json:"type"`
	Label       Text            `json:"label,omitempty"`
	Help        Text            `json:"help,omitempty"`
	Placeholder Text            `json:"placeholder,omitempty"`
	Required    bool            `json:"required,omitempty"`
	Default     json.RawMessage `json:"default,omitempty"`
	Min         *float64        `json:"min,omitempty"`
	Max         *float64        `json:"max,omitempty"`
	Options     []ConfigOption  `json:"options,omitempty"`
	// Fields and MaxItems are for type list: the fields of one item.
	Fields   []ConfigField `json:"fields,omitempty"`
	MaxItems int           `json:"max_items,omitempty"`
}

type ConfigOption struct {
	Value string `json:"value"`
	Label Text   `json:"label,omitempty"`
}

func (s *ConfigSchema) validate() error {
	return validateFields(s.Fields, true)
}

func validateFields(fields []ConfigField, top bool) error {
	if len(fields) > maxFields {
		return fmt.Errorf("config_schema: more than %d fields", maxFields)
	}
	seen := map[string]bool{}
	for i := range fields {
		f := &fields[i]
		where := "config_schema: field " + strconv.Quote(f.Key)
		if !keyRE.MatchString(f.Key) {
			return fmt.Errorf("config_schema: key %q must be 1-40 characters of a-z, 0-9 and _, starting with a letter", f.Key)
		}
		if seen[f.Key] {
			return fmt.Errorf("%s appears twice", where)
		}
		seen[f.Key] = true
		if f.Label.tooLong(maxLabelLen) || f.Placeholder.tooLong(maxLabelLen) || f.Help.tooLong(maxHelpLen) {
			return fmt.Errorf("%s: label, placeholder or help is too long", where)
		}
		if f.Min != nil && f.Max != nil && *f.Min > *f.Max {
			return fmt.Errorf("%s: min is greater than max", where)
		}
		switch f.Type {
		case FieldString, FieldText, FieldNumber, FieldInteger, FieldBoolean, FieldStringList:
		case FieldSecret:
			if len(f.Default) > 0 {
				return fmt.Errorf("%s: a secret cannot have a default", where)
			}
		case FieldSelect:
			if len(f.Options) == 0 || len(f.Options) > maxOptions {
				return fmt.Errorf("%s: select needs 1-%d options", where, maxOptions)
			}
			values := map[string]bool{}
			for _, o := range f.Options {
				if o.Value == "" || len(o.Value) > maxLabelLen || values[o.Value] || o.Label.tooLong(maxLabelLen) {
					return fmt.Errorf("%s: option values must be unique, non-empty and short", where)
				}
				values[o.Value] = true
			}
		case FieldList:
			if !top {
				return fmt.Errorf("%s: a list cannot be inside a list", where)
			}
			if len(f.Fields) == 0 {
				return fmt.Errorf("%s: list needs fields", where)
			}
			if f.MaxItems < 0 || f.MaxItems > maxListItems {
				return fmt.Errorf("%s: max_items must be between 1 and %d", where, maxListItems)
			}
			if len(f.Default) > 0 {
				return fmt.Errorf("%s: a list cannot have a default", where)
			}
			if err := validateFields(f.Fields, false); err != nil {
				return err
			}
		default:
			return fmt.Errorf("%s: unknown type %q", where, f.Type)
		}
		if f.Type != FieldList && len(f.Fields) > 0 {
			return fmt.Errorf("%s: only a list has fields", where)
		}
		if len(f.Default) > 0 {
			var v any
			if err := json.Unmarshal(f.Default, &v); err != nil {
				return fmt.Errorf("%s: default is not valid JSON", where)
			}
			if err := f.check(v); err != nil {
				return fmt.Errorf("%s: default %w", where, err)
			}
		}
	}
	return nil
}

func (f *ConfigField) maxItems() int {
	if f.MaxItems > 0 {
		return f.MaxItems
	}
	return defaultMaxLen
}

// ConfigError names the field a config value is wrong for.
type ConfigError struct {
	Path string // key, or list.index.key
	Err  error
}

func (e *ConfigError) Error() string { return e.Path + ": " + e.Err.Error() }

// Check reports whether cfg fits the schema. Keys the schema does not
// name are left alone.
func (s *ConfigSchema) Check(cfg map[string]any) error {
	return checkFields(s.Fields, cfg, "")
}

func checkFields(fields []ConfigField, obj map[string]any, prefix string) error {
	for i := range fields {
		f := &fields[i]
		path := prefix + f.Key
		v, ok := obj[f.Key]
		if !ok || v == nil || v == "" {
			if f.Required {
				return &ConfigError{path, errors.New("is required")}
			}
			continue
		}
		if f.Type == FieldList {
			items, ok := v.([]any)
			if !ok {
				return &ConfigError{path, errors.New("must be a list")}
			}
			if len(items) > f.maxItems() {
				return &ConfigError{path, fmt.Errorf("has more than %d items", f.maxItems())}
			}
			if f.Required && len(items) == 0 {
				return &ConfigError{path, errors.New("is required")}
			}
			for n, it := range items {
				m, ok := it.(map[string]any)
				if !ok {
					return &ConfigError{fmt.Sprintf("%s.%d", path, n), errors.New("must be an object")}
				}
				if err := checkFields(f.Fields, m, fmt.Sprintf("%s.%d.", path, n)); err != nil {
					return err
				}
			}
			continue
		}
		if err := f.check(v); err != nil {
			return &ConfigError{path, err}
		}
	}
	return nil
}

func (f *ConfigField) check(v any) error {
	switch f.Type {
	case FieldString, FieldSecret, FieldText:
		s, ok := v.(string)
		limit := maxStringLen
		if f.Type == FieldText {
			limit = maxTextLen
		}
		if !ok {
			return errors.New("must be a string")
		}
		if len(s) > limit {
			return fmt.Errorf("is longer than %d bytes", limit)
		}
	case FieldNumber, FieldInteger:
		n, ok := v.(float64)
		if !ok {
			return errors.New("must be a number")
		}
		if f.Type == FieldInteger && n != math.Trunc(n) {
			return errors.New("must be a whole number")
		}
		if f.Min != nil && n < *f.Min {
			return fmt.Errorf("must be at least %v", *f.Min)
		}
		if f.Max != nil && n > *f.Max {
			return fmt.Errorf("must be at most %v", *f.Max)
		}
	case FieldBoolean:
		if _, ok := v.(bool); !ok {
			return errors.New("must be true or false")
		}
	case FieldSelect:
		s, _ := v.(string)
		for _, o := range f.Options {
			if o.Value == s {
				return nil
			}
		}
		return errors.New("is not one of the options")
	case FieldStringList:
		items, ok := v.([]any)
		if !ok || len(items) > maxListItems {
			return fmt.Errorf("must be a list of at most %d strings", maxListItems)
		}
		for _, it := range items {
			if s, ok := it.(string); !ok || len(s) > maxStringLen {
				return errors.New("must be a list of strings")
			}
		}
	case FieldList:
		return errors.New("a list cannot be checked here")
	}
	return nil
}

// HasSecrets reports whether any field is a secret.
func (s *ConfigSchema) HasSecrets() bool {
	for _, f := range s.Fields {
		if f.Type == FieldSecret {
			return true
		}
		for _, sub := range f.Fields {
			if sub.Type == FieldSecret {
				return true
			}
		}
	}
	return false
}

// walkSecrets calls fn for every secret field present in cfg with its path
// and the object holding it.
func (s *ConfigSchema) walkSecrets(cfg map[string]any, fn func(path string, obj map[string]any, key string)) {
	for _, f := range s.Fields {
		switch f.Type {
		case FieldSecret:
			if _, ok := cfg[f.Key]; ok {
				fn(f.Key, cfg, f.Key)
			}
		case FieldList:
			items, _ := cfg[f.Key].([]any)
			for n, it := range items {
				m, ok := it.(map[string]any)
				if !ok {
					continue
				}
				for _, sub := range f.Fields {
					if _, ok := m[sub.Key]; ok && sub.Type == FieldSecret {
						fn(fmt.Sprintf("%s.%d.%s", f.Key, n, sub.Key), m, sub.Key)
					}
				}
			}
		}
	}
}

// MaskSecrets replaces every set secret with SecretMask + "@" + its path,
// which the panel shows and sends back unchanged to keep the secret.
func (s *ConfigSchema) MaskSecrets(cfg map[string]any) {
	s.walkSecrets(cfg, func(path string, obj map[string]any, key string) {
		if v, ok := obj[key].(string); ok && v != "" {
			obj[key] = SecretMask + "@" + path
		} else {
			delete(obj, key)
		}
	})
}

// StripSecrets removes every secret.
func (s *ConfigSchema) StripSecrets(cfg map[string]any) {
	s.walkSecrets(cfg, func(_ string, obj map[string]any, key string) { delete(obj, key) })
}

// RestoreSecrets replaces masked values in cfg with the stored secrets they
// name in old. A mask only ever resolves to a secret field with the same
// key, so it cannot move a secret into a field the panel shows.
func (s *ConfigSchema) RestoreSecrets(cfg, old map[string]any) {
	stored := map[string]string{}
	s.walkSecrets(old, func(path string, obj map[string]any, key string) {
		if v, ok := obj[key].(string); ok {
			stored[path] = v
		}
	})
	s.walkSecrets(cfg, func(path string, obj map[string]any, key string) {
		v, ok := obj[key].(string)
		if !ok || !strings.HasPrefix(v, SecretMask) {
			return
		}
		ref := path
		if at := strings.IndexByte(v, '@'); at >= 0 {
			ref = v[at+1:]
		}
		if keyOf(ref) == key {
			if old, ok := stored[ref]; ok && old != "" {
				obj[key] = old
				return
			}
		}
		delete(obj, key)
	})
}

func keyOf(path string) string {
	if i := strings.LastIndexByte(path, '.'); i >= 0 {
		return path[i+1:]
	}
	return path
}
