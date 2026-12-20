// Package notify delivers alert messages through the registered channel
// types using a persistent outbox with retries.
package notify

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/AxT-Team/ACAgent/internal/server/store"
)

const (
	maxAttempts  = 6
	baseBackoff  = 30 * time.Second
	pollInterval = 5 * time.Second
	sendTimeout  = 20 * time.Second
)

// kinds lists every channel type, in the order the web UI shows them. To
// add a channel type, define its Kind in a new file and append it here; the
// web UI builds the settings form from the Kind's fields.
var kinds = []*Kind{&telegramKind, &emailKind, &wecomKind, &dingtalkKind, &feishuKind, &webhookKind}

type Worker struct {
	store *store.Store
	log   *slog.Logger
}

func NewWorker(st *store.Store, log *slog.Logger) *Worker {
	return &Worker{store: st, log: log}
}

func (w *Worker) Run(ctx context.Context) {
	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			w.flush(ctx)
		}
	}
}

func (w *Worker) flush(ctx context.Context) {
	due, err := w.store.DueNotifications(ctx, 20)
	if err != nil {
		w.log.Error("load notifications", "err", err)
		return
	}
	for _, n := range due {
		ch, err := w.store.GetChannel(ctx, n.ChannelID)
		if err != nil {
			_ = w.store.MarkNotification(ctx, n.ID, "failed", n.Attempts, 0, "channel not found")
			continue
		}
		attempts := n.Attempts + 1
		err = w.Send(ctx, ch, n.Title, n.Body)
		switch {
		case err == nil:
			_ = w.store.MarkNotification(ctx, n.ID, "sent", attempts, 0, "")
		case attempts >= maxAttempts:
			w.log.Warn("notification failed permanently", "channel", ch.Name, "err", err)
			_ = w.store.MarkNotification(ctx, n.ID, "failed", attempts, 0, err.Error())
		default:
			next := time.Now().Add(baseBackoff << (attempts - 1))
			w.log.Warn("notification failed, will retry", "channel", ch.Name, "at", next, "err", err)
			_ = w.store.MarkNotification(ctx, n.ID, "pending", attempts, next.UnixMilli(), err.Error())
		}
	}
}

// Send delivers one message immediately; used by the worker and the test button.
func (w *Worker) Send(ctx context.Context, ch *store.Channel, title, body string) error {
	k, ok := lookup(ch.Type)
	if !ok {
		return fmt.Errorf("unsupported channel type %q", ch.Type)
	}
	ctx, cancel := context.WithTimeout(ctx, sendTimeout)
	defer cancel()
	return k.send(ctx, ch.Config, title, body)
}
