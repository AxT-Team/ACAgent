//go:build !windows

package main

import (
	"context"
	"io"
	"os"
)

func isService() bool { return false }

func serviceLog(string) io.Writer { return os.Stderr }

func runService(run func(context.Context) error) error { return run(context.Background()) }
