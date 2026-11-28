//go:build unix

package plugins

import (
	"os/exec"
	"syscall"
)

// ownGroup makes cancelling cmd stop everything it started.
func ownGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
}
