package monitor

import (
	"testing"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

func TestValidateRetries(t *testing.T) {
	for _, c := range []struct {
		retries int
		ok      bool
	}{{-1, false}, {0, true}, {MaxRetries, true}, {MaxRetries + 1, false}} {
		m := &store.Monitor{Name: "x", Type: "push", Retries: c.retries}
		if err := Validate(m); (err == nil) != c.ok {
			t.Errorf("retries %d: err = %v", c.retries, err)
		}
	}
}
