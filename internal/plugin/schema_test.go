package plugin

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

const testSchema = `{"fields":[
	{"key":"interval","type":"integer","label":{"zh-CN":"间隔","en-US":"Interval"},"min":5,"max":60,"default":10},
	{"key":"mode","type":"select","options":[{"value":"a"},{"value":"b","label":"B"}]},
	{"key":"token","type":"secret","label":"Token"},
	{"key":"names","type":"string_list"},
	{"key":"endpoints","type":"list","max_items":3,"fields":[
		{"key":"url","type":"string","required":true},
		{"key":"api_key","type":"secret"}
	]}
]}`

func schema(t *testing.T) *ConfigSchema {
	t.Helper()
	var s ConfigSchema
	if err := json.Unmarshal([]byte(testSchema), &s); err != nil {
		t.Fatal(err)
	}
	if err := s.validate(); err != nil {
		t.Fatal(err)
	}
	return &s
}

func obj(t *testing.T, s string) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal([]byte(s), &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func TestSchemaValidate(t *testing.T) {
	s := schema(t)
	if s.Fields[0].Label["en-US"] != "Interval" || s.Fields[2].Label[""] != "Token" {
		t.Fatalf("labels: %+v", s.Fields)
	}
	for _, bad := range []string{
		`{"fields":[{"key":"A","type":"string"}]}`,
		`{"fields":[{"key":"a","type":"string"},{"key":"a","type":"string"}]}`,
		`{"fields":[{"key":"a","type":"color"}]}`,
		`{"fields":[{"key":"a","type":"select"}]}`,
		`{"fields":[{"key":"a","type":"secret","default":"x"}]}`,
		`{"fields":[{"key":"a","type":"integer","default":1.5}]}`,
		`{"fields":[{"key":"a","type":"number","min":2,"max":1}]}`,
		`{"fields":[{"key":"a","type":"list","fields":[{"key":"b","type":"list","fields":[{"key":"c","type":"string"}]}]}]}`,
		`{"fields":[{"key":"a","type":"string","fields":[{"key":"c","type":"string"}]}]}`,
	} {
		var s ConfigSchema
		if json.Unmarshal([]byte(bad), &s) == nil && s.validate() == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}

func TestSchemaCheck(t *testing.T) {
	s := schema(t)
	if err := s.Check(obj(t, `{"interval":20,"mode":"b","names":["x"],"endpoints":[{"url":"u","api_key":"k"}],"extra":true}`)); err != nil {
		t.Fatal(err)
	}
	for in, path := range map[string]string{
		`{"interval":4}`:                    "interval",
		`{"interval":"5"}`:                  "interval",
		`{"mode":"c"}`:                      "mode",
		`{"names":[1]}`:                     "names",
		`{"endpoints":[{"api_key":"k"}]}`:   "endpoints.0.url",
		`{"endpoints":[{},{},{},{}]}`:       "endpoints",
		`{"endpoints":[{"url":"u"},"bad"]}`: "endpoints.1",
	} {
		err := s.Check(obj(t, in))
		ce, ok := err.(*ConfigError)
		if !ok || ce.Path != path {
			t.Errorf("%s: %v, want an error for %s", in, err, path)
		}
	}
}

func TestSecretsAreMaskedAndRestored(t *testing.T) {
	s := schema(t)
	stored := `{"token":"t0","interval":10,"endpoints":[{"url":"a","api_key":"ka"},{"url":"b","api_key":"kb"},{"url":"c","api_key":""}]}`

	shown := obj(t, stored)
	s.MaskSecrets(shown)
	b, _ := json.Marshal(shown)
	if strings.Contains(string(b), "t0") || strings.Contains(string(b), "ka") || strings.Contains(string(b), "kb") {
		t.Fatalf("masked config leaks a secret: %s", b)
	}
	if shown["token"] != SecretMask+"@token" {
		t.Fatalf("token mask = %v", shown["token"])
	}

	// the first endpoint is removed, a new one added, the token replaced;
	// masks still name the secrets they stand for
	edited := obj(t, string(b))
	eps := edited["endpoints"].([]any)
	edited["endpoints"] = []any{eps[1], map[string]any{"url": "d", "api_key": "kd"}}
	edited["token"] = "t1"
	s.RestoreSecrets(edited, obj(t, stored))
	want := obj(t, `{"token":"t1","interval":10,"endpoints":[{"url":"b","api_key":"kb"},{"url":"d","api_key":"kd"}]}`)
	if !reflect.DeepEqual(edited, want) {
		t.Fatalf("restored = %v", edited)
	}

	// a mask cannot pull a secret into another field, and an unknown mask
	// is dropped
	forged := obj(t, `{"endpoints":[{"url":"x","api_key":"********@token"}],"token":"********@endpoints.9.api_key"}`)
	s.RestoreSecrets(forged, obj(t, stored))
	if _, ok := forged["token"]; ok {
		t.Fatalf("forged token kept: %v", forged)
	}
	if _, ok := forged["endpoints"].([]any)[0].(map[string]any)["api_key"]; ok {
		t.Fatalf("secret moved across keys: %v", forged)
	}

	stripped := obj(t, stored)
	s.StripSecrets(stripped)
	b, _ = json.Marshal(stripped)
	if strings.Contains(string(b), "api_key") || strings.Contains(string(b), "token") {
		t.Fatalf("stripped = %s", b)
	}
}

func TestOfficialSignature(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	defer UseOfficialKeysForTest(pub)()
	id := ID([]byte("package"))
	sig := Sign(priv, id)
	if !VerifyOfficial(id, sig) {
		t.Fatal("valid signature rejected")
	}
	other := ID([]byte("other package"))
	_, stranger, _ := ed25519.GenerateKey(rand.Reader)
	for name, c := range map[string][2]string{
		"other package": {other, sig},
		"other key":     {id, Sign(stranger, id)},
		"empty":         {id, ""},
		"not base64":    {id, "!!"},
		"bad id":        {"x", sig},
	} {
		if VerifyOfficial(c[0], c[1]) {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestManifestIcon(t *testing.T) {
	for icon, ok := range map[string]bool{
		"": true, "container": true, "chart-column": true, "gauge": true,
		"Container": false, "a--b": false, "-a": false, "x y": false, "../x": false,
		strings.Repeat("a", 49): false,
	} {
		m := Manifest{Name: "x", Version: "1", Page: "index.html", Icon: icon}
		if err := m.validate(); (err == nil) != ok {
			t.Errorf("icon %q: err = %v, want ok = %v", icon, err, ok)
		}
	}
}
