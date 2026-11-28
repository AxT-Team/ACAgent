//go:build !unix

package plugins

import "os/exec"

func ownGroup(*exec.Cmd) {}
