package api

import (
	"context"
	"net/http"
	"time"

	"github.com/coder/websocket"
)

// browserWS streams hub events (agent/monitor/alert) as JSON text frames.
// It is read-only: messages from the browser are ignored.
func (s *Server) browserWS(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.auth.AllowedOrigins()})
	if err != nil {
		return
	}
	defer conn.CloseNow()

	ctx := conn.CloseRead(context.WithoutCancel(r.Context()))
	events, unsubscribe := s.hub.Subscribe()
	defer unsubscribe()

	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case payload := <-events:
			wctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := conn.Write(wctx, websocket.MessageText, payload)
			cancel()
			if err != nil {
				return
			}
		case <-ping.C:
			if err := conn.Ping(ctx); err != nil {
				return
			}
		}
	}
}
