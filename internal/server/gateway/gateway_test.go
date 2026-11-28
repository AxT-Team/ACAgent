package gateway

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"

	"github.com/AxT-Team/ACAgent/internal/server/hub"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type noTasks struct{}

func (noTasks) TasksFor(context.Context, string) *pb.TaskSync                 { return &pb.TaskSync{} }
func (noTasks) RecordAgentResults(context.Context, string, []*pb.ProbeResult) {}
func (noTasks) Record(context.Context, string, []*pb.FileReport)              {}

type noProcs struct{}

func (noProcs) Record(context.Context, string, uint64, *pb.ProcessSnapshot) {}

type noPlugins struct{}

func (noPlugins) PackageFor(string, string) (string, bool)               { return "", false }
func (noPlugins) RecordStatus(context.Context, string, *pb.PluginStatus) {}
func (noPlugins) RecordReport(context.Context, string, *pb.PluginReport) {}

func TestShutdownClosesAgentSessions(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()
	if err := st.CreateAgent(ctx, "a1", "edge", "", HashToken("secret")); err != nil {
		t.Fatal(err)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	gw := New(st, hub.New(), noTasks{}, noTasks{}, noProcs{}, noPlugins{}, 5, func(*http.Request) string { return "127.0.0.1" }, log)
	srv := httptest.NewServer(gw)
	defer srv.Close()

	header := http.Header{}
	header.Set("Authorization", "Bearer secret")
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	hello, _ := proto.Marshal(&pb.Envelope{Body: &pb.Envelope_Hello{Hello: &pb.Hello{AgentVersion: "test"}}})
	if err := conn.Write(ctx, websocket.MessageBinary, hello); err != nil {
		t.Fatal(err)
	}
	if _, _, err := conn.Read(ctx); err != nil { // hello ack
		t.Fatal(err)
	}

	// the client keeps reading so it answers the close handshake
	closed := make(chan error, 1)
	go func() {
		for {
			if _, _, err := conn.Read(ctx); err != nil {
				closed <- err
				return
			}
		}
	}()

	shutdownCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	start := time.Now()
	if err := gw.Shutdown(shutdownCtx); err != nil {
		t.Fatalf("shutdown: %v", err)
	}
	select {
	case err := <-closed:
		var ce websocket.CloseError
		if !errors.As(err, &ce) {
			t.Fatalf("expected a close frame, got %v", err)
		}
		if ce.Code != websocket.StatusGoingAway {
			t.Fatalf("close code %v, want going away", ce.Code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("agent connection still open after shutdown")
	}
	if time.Since(start) > 3*time.Second {
		t.Fatalf("shutdown took %v", time.Since(start))
	}

	// new connections are refused while shutting down
	if _, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), &websocket.DialOptions{HTTPHeader: header}); err == nil || res == nil || res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("dial after shutdown: %v", err)
	}
}
