package probe

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func TestHTTPStatusRange(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		code, _ := strconv.Atoi(r.URL.Query().Get("code"))
		w.WriteHeader(code)
	}))
	defer srv.Close()

	cases := []struct {
		code     int
		min, max uint32
		ok       bool
	}{
		{200, 0, 0, true},
		{302, 0, 0, true},
		{404, 0, 0, false},
		{200, 200, 0, true}, // only a minimum used to reject everything
		{204, 200, 0, true},
		{500, 200, 0, false},
		{401, 401, 0, true},
		{403, 401, 0, false},
		{204, 0, 299, true},
		{302, 0, 299, false},
		{503, 500, 599, true},
	}
	for _, c := range cases {
		spec := &pb.HttpSpec{
			Url:             srv.URL + "/?code=" + strconv.Itoa(c.code),
			ExpectStatusMin: c.min,
			ExpectStatusMax: c.max,
		}
		if r := runHTTP(context.Background(), spec, nil); r.OK != c.ok {
			t.Errorf("status %d with range %d..%d: ok=%v (%s), want %v", c.code, c.min, c.max, r.OK, r.Error, c.ok)
		}
	}
}

func TestGuardBlocksDeniedAddresses(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer srv.Close()
	guard, err := NewGuard([]string{"127.0.0.0/8", "::1/128"})
	if err != nil {
		t.Fatal(err)
	}
	if r := runHTTP(context.Background(), &pb.HttpSpec{Url: srv.URL}, guard); r.OK || !strings.Contains(r.Error, "deny_cidrs") {
		t.Fatalf("denied address: %+v", r)
	}
	other, _ := NewGuard([]string{"169.254.169.254/32"})
	if r := runHTTP(context.Background(), &pb.HttpSpec{Url: srv.URL}, other); !r.OK {
		t.Fatalf("allowed address: %+v", r)
	}
}

func TestValidateHTTPStatusRange(t *testing.T) {
	for _, c := range []struct {
		min, max uint32
		ok       bool
	}{{0, 0, true}, {200, 0, true}, {200, 299, true}, {300, 200, false}, {200, 700, false}, {600, 0, false}} {
		task := &pb.ProbeTask{IntervalS: 60, TimeoutS: 10, Spec: &pb.ProbeTask_Http{Http: &pb.HttpSpec{
			Url: "https://example.com", ExpectStatusMin: c.min, ExpectStatusMax: c.max,
		}}}
		if err := Validate(task); (err == nil) != c.ok {
			t.Errorf("range %d..%d: err=%v, want ok=%v", c.min, c.max, err, c.ok)
		}
	}
}
