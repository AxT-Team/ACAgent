// Command acagent collects host metrics and runs probes for acserver.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/AxT-Team/ACAgent/internal/agent"
	"github.com/AxT-Team/ACAgent/internal/agent/config"
)

var version = "dev"

func main() {
	if len(os.Args) > 1 && os.Args[1] == "plugin" {
		os.Exit(pluginCommand(os.Args[2:]))
	}
	configPath := flag.String("config", config.DefaultPath(), "config file path")
	showVersion := flag.Bool("version", false, "print version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}

	service := isService()
	logOut := io.Writer(os.Stderr)
	if service {
		logOut = serviceLog(*configPath)
	}
	log := slog.New(slog.NewTextHandler(logOut, nil))
	cfg, err := config.Load(*configPath)
	if err != nil {
		log.Error("load config", "err", err)
		os.Exit(1)
	}

	log.Info("acagent starting", "version", version, "endpoints", len(cfg.Server.Endpoints))
	run := func(ctx context.Context) error { return agent.New(cfg, version, log).Run(ctx) }
	if service {
		if err := runService(run); err != nil {
			log.Error("agent stopped", "err", err)
			os.Exit(1)
		}
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx); err != nil {
		log.Error("agent stopped", "err", err)
		os.Exit(1)
	}
}
