// Command acagent collects host metrics and runs probes for acserver.
package main

import (
	"context"
	"flag"
	"fmt"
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
	configPath := flag.String("config", "/etc/acagent/config.yaml", "config file path")
	showVersion := flag.Bool("version", false, "print version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}

	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	cfg, err := config.Load(*configPath)
	if err != nil {
		log.Error("load config", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log.Info("acagent starting", "version", version, "endpoints", len(cfg.Server.Endpoints))
	if err := agent.New(cfg, version, log).Run(ctx); err != nil {
		log.Error("agent stopped", "err", err)
		os.Exit(1)
	}
}
