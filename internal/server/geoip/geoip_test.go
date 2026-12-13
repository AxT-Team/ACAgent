package geoip

import "testing"

func TestCountry(t *testing.T) {
	for ip, want := range map[string]string{
		"8.8.8.8":        "US",
		"::ffff:8.8.8.8": "US",
		"10.0.0.1":       "",
		"192.168.1.10":   "",
		"127.0.0.1":      "",
		"::1":            "",
		"not-an-ip":      "",
		"":               "",
	} {
		if got := Country(ip); got != want {
			t.Errorf("Country(%q) = %q, want %q", ip, got, want)
		}
	}
	if got := Country("2001:4860:4860::8888"); len(got) != 2 {
		t.Errorf("IPv6 lookup = %q, want a country code", got)
	}
}
