// Command acserver is the ACAgent dashboard, API and agent gateway.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/AxT-Team/ACAgent/internal/probe"
	"github.com/AxT-Team/ACAgent/internal/server/alert"
	"github.com/AxT-Team/ACAgent/internal/server/api"
	"github.com/AxT-Team/ACAgent/internal/server/auth"
	"github.com/AxT-Team/ACAgent/internal/server/config"
	"github.com/AxT-Team/ACAgent/internal/server/files"
	"github.com/AxT-Team/ACAgent/internal/server/gateway"
	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/monitor"
	"github.com/AxT-Team/ACAgent/internal/server/notify"
	"github.com/AxT-Team/ACAgent/internal/server/plugins"
	"github.com/AxT-Team/ACAgent/internal/server/procmon"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	"github.com/AxT-Team/ACAgent/web"
)

var version = "dev"

func main() {
	configPath := flag.String("config", "/etc/acserver/config.yaml", "config file path")
	showVersion := flag.Bool("version", false, "print version and exit")
	flag.Usage = func() {
		fmt.Fprintf(os.Stderr, "usage:\n  acserver [-config path]                     run the server\n")
		fmt.Fprintf(os.Stderr, "  acserver [-config path] passwd <user> [pw]  create user or reset password, a random one if pw is omitted\n\n")
		flag.PrintDefaults()
	}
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

	if cfg.TrustProxy && len(cfg.TrustedProxies) == 0 {
		log.Warn("trust_proxy is deprecated and now only trusts loopback and private addresses, set trusted_proxies instead")
	}

	switch flag.Arg(0) {
	case "":
		err = serve(cfg, log)
	case "passwd":
		err = passwd(cfg, flag.Arg(1), flag.Arg(2))
	default:
		flag.Usage()
		os.Exit(2)
	}
	if err != nil {
		log.Error("acserver failed", "err", err)
		os.Exit(1)
	}
}

func passwd(cfg *config.Config, username, password string) error {
	if username == "" {
		return errors.New("usage: passwd <user> [password]")
	}
	generated := password == ""
	if generated {
		password = auth.RandomToken(12)
	} else if len(password) < 8 {
		return errors.New("password must be at least 8 characters")
	}
	st, err := store.Open(cfg.DataDir)
	if err != nil {
		return err
	}
	defer st.Close()
	ctx := context.Background()
	if err := st.UpsertUser(ctx, username, auth.HashPassword(password)); err != nil {
		return err
	}
	if err := st.DeleteUserSessions(ctx, username); err != nil {
		return err
	}
	if generated {
		fmt.Printf("password for %s: %s\n", username, password)
	} else {
		fmt.Println("password updated for", username)
	}
	return nil
}

func serve(cfg *config.Config, log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, err := store.Open(cfg.DataDir)
	if err != nil {
		return err
	}
	defer st.Close()

	if err := ensureAdmin(ctx, cfg, st, log); err != nil {
		return err
	}

	guard, err := probe.NewGuard(cfg.Probes.DenyCIDRs)
	if err != nil {
		return fmt.Errorf("probes.deny_cidrs: %w", err)
	}
	h := hub.New()
	monitors := monitor.New(st, h, guard, log.With("module", "monitor"))
	fileWatches := files.New(st, log.With("module", "files"))
	processes := procmon.New(st, log.With("module", "processes"))
	monitors.AddSource(fileWatches)
	pluginSvc := plugins.New(st, cfg.DataDir, log.With("module", "plugins"))
	monitors.AddSource(processes)
	monitors.AddSource(pluginSvc)
	pluginSvc.SetResync(monitors.Resync)
	if err := pluginSvc.Start(ctx); err != nil {
		return err
	}
	fileWatches.SetResync(monitors.Resync)
	processes.SetResync(monitors.Resync)
	if err := processes.Start(ctx); err != nil {
		return err
	}
	if err := fileWatches.Start(ctx); err != nil {
		return err
	}
	if err := monitors.Start(ctx); err != nil {
		return err
	}
	notifier := notify.NewWorker(st, log.With("module", "notify"))
	go notifier.Run(ctx)
	go alert.New(st, h, monitors, fileWatches, processes, cfg.Agent.OfflineAfter, log.With("module", "alert")).Run(ctx)
	go maintenance(ctx, cfg, st, log.With("module", "maintenance"))

	secureCookie := strings.HasPrefix(cfg.PublicURL, "https://")
	apiServer := api.New(cfg, st, h, monitors, fileWatches, processes, pluginSvc, auth.NewManager(st, secureCookie, cfg.AllowedOrigins), notifier, web.Dist(), log.With("module", "api"))
	apiServer.Version = version
	gw := gateway.New(st, h, monitors, fileWatches, processes, pluginSvc, cfg.Agent.ReportIntervalS, apiServer.ClientIP, log.With("module", "gateway"))

	mux := http.NewServeMux()
	mux.Handle("/agent/ws", gw)
	mux.HandleFunc("GET /agent/plugins/{id}", gw.ServePackage)
	mux.Handle("/", apiServer.Handler())

	srv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    64 << 10,
	}
	// wait for requests and agent sessions to finish before the deferred
	// store.Close, so nothing writes to a closed database
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
		if err := gw.Shutdown(shutdownCtx); err != nil {
			log.Warn("agent connections did not close in time", "err", err)
		}
	}()

	log.Info("acserver listening", "addr", cfg.Listen, "version", version, "data_dir", cfg.DataDir)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-stopped
	return nil
}

// ensureAdmin creates the first user on an empty database.
func ensureAdmin(ctx context.Context, cfg *config.Config, st *store.Store, log *slog.Logger) error {
	n, err := st.CountUsers(ctx)
	if err != nil {
		return err
	}
	if n > 0 {
		// the database survived (e.g. a Docker volume), so no new password
		log.Info("existing database, no initial password generated; reset one with: acserver passwd "+cfg.Admin.Username, "users", n)
		return nil
	}
	password := cfg.Admin.Password
	if password == "" {
		password = auth.RandomToken(12)
		log.Warn("created initial admin user, change the password after login",
			"username", cfg.Admin.Username, "password", password)
	}
	return st.UpsertUser(ctx, cfg.Admin.Username, auth.HashPassword(password))
}

func maintenance(ctx context.Context, cfg *config.Config, st *store.Store, log *slog.Logger) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	runs := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		if err := st.RollupMinutes(ctx); err != nil {
			log.Error("rollup", "err", err)
		}
		runs++
		if runs%60 == 1 {
			if _, err := st.Prune(ctx, st.EffectiveRetention(ctx, api.ConfigRetention(cfg))); err != nil {
				log.Error("prune", "err", err)
			}
		}
	}
}
