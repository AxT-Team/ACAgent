package auth

import (
	"strconv"
	"testing"
	"time"
)

func TestThrottle(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	th := NewThrottle()
	th.now = func() time.Time { return now }

	for i := 0; i < ipPolicy.free; i++ {
		th.Fail("10.0.0.1", "admin")
	}
	if w := th.Wait("10.0.0.1", "admin"); w != 0 {
		t.Fatalf("free attempts must not block: %v", w)
	}
	th.Fail("10.0.0.1", "admin")
	if w := th.Wait("10.0.0.1", "admin"); w != time.Second {
		t.Fatalf("first block: %v", w)
	}
	if w := th.Wait("10.0.0.2", "other"); w != 0 {
		t.Fatalf("other address and account: %v", w)
	}
	th.Fail("10.0.0.1", "admin")
	th.Fail("10.0.0.1", "admin")
	if w := th.Wait("10.0.0.1", "x"); w != 4*time.Second {
		t.Fatalf("delay must double: %v", w)
	}

	// the account is blocked from any address once its own limit is hit
	for i := 0; i < userPolicy.free; i++ {
		th.Fail("10.0.1."+strconv.Itoa(i), "Admin ")
	}
	if w := th.Wait("10.9.9.9", "admin"); w == 0 {
		t.Fatal("account limit is shared across addresses")
	}

	for i := 0; i < 40; i++ {
		th.Fail("10.0.0.1", "admin")
	}
	if w := th.Wait("10.0.0.1", ""); w != ipPolicy.maxDelay {
		t.Fatalf("address cap: %v", w)
	}
	if w := th.Wait("", "admin"); w != userPolicy.maxDelay {
		t.Fatalf("account cap: %v", w)
	}

	th.Reset("10.0.0.1", "admin")
	if w := th.Wait("10.0.0.1", "admin"); w != 0 {
		t.Fatalf("reset: %v", w)
	}

	// failures are forgotten after a quiet hour
	for i := 0; i < ipPolicy.free+1; i++ {
		th.Fail("10.0.0.3", "")
	}
	now = now.Add(throttleForget + time.Minute)
	th.Fail("10.0.0.3", "")
	if w := th.Wait("10.0.0.3", ""); w != 0 {
		t.Fatalf("stale failures must be forgotten: %v", w)
	}
}

func TestThrottleBounded(t *testing.T) {
	th := NewThrottle()
	for i := 0; i < throttleMaxEntries*2; i++ {
		th.Fail("", "user"+strconv.Itoa(i))
	}
	if n := len(th.user); n > throttleMaxEntries {
		t.Fatalf("table grew to %d entries", n)
	}
}
