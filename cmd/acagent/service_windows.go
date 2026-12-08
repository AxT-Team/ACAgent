//go:build windows

package main

import (
	"context"
	"io"
	"os"
	"path/filepath"

	"golang.org/x/sys/windows/svc"
)

const maxServiceLog = 10 << 20

// isService reports whether the Windows service manager started the agent.
func isService() bool {
	ok, err := svc.IsWindowsService()
	return err == nil && ok
}

// serviceLog is acagent.log next to the config file; a service has no
// console. It starts over once it grows past maxServiceLog.
func serviceLog(configPath string) io.Writer {
	path := filepath.Join(filepath.Dir(configPath), "acagent.log")
	if fi, err := os.Stat(path); err == nil && fi.Size() > maxServiceLog {
		_ = os.Remove(path)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return os.Stderr
	}
	return f
}

func runService(run func(context.Context) error) error {
	h := &handler{run: run}
	if err := svc.Run("acagent", h); err != nil {
		return err
	}
	return h.err
}

type handler struct {
	run func(context.Context) error
	err error
}

func (h *handler) Execute(_ []string, req <-chan svc.ChangeRequest, status chan<- svc.Status) (bool, uint32) {
	status <- svc.Status{State: svc.StartPending}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- h.run(ctx) }()
	status <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case h.err = <-done:
			if h.err != nil {
				// a non-zero exit lets the service recovery actions restart it
				return true, 1
			}
			return false, 0
		case c := <-req:
			switch c.Cmd {
			case svc.Interrogate:
				status <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				status <- svc.Status{State: svc.StopPending}
				cancel()
				h.err = <-done
				return false, 0
			}
		}
	}
}
