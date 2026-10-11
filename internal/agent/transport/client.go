// Package transport maintains the WSS connection to acserver. The server can
// only send the fixed message types handled in handleMessage.
package transport

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"google.golang.org/protobuf/proto"

	"github.com/AxT-Team/ACAgent/internal/agent/buffer"
	"github.com/AxT-Team/ACAgent/internal/agent/config"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	maxFrameSize   = 1 << 20
	pingInterval   = 25 * time.Second
	pongTimeout    = 75 * time.Second
	writeTimeout   = 10 * time.Second
	dialTimeout    = 15 * time.Second
	minBackoff     = time.Second
	maxBackoff     = 60 * time.Second
	stableDuration = time.Minute
)

// Handler receives the declarative messages coming from the server.
type Handler interface {
	HelloInfo() *pb.Hello
	OnHelloAck(*pb.HelloAck)
	OnTaskSync(*pb.TaskSync)
	OnSetReportInterval(*pb.SetReportInterval)
}

type Client struct {
	cfg     config.Server
	buf     *buffer.Buffer
	handler Handler
	log     *slog.Logger
	version string
}

func New(cfg config.Server, buf *buffer.Buffer, handler Handler, version string, log *slog.Logger) *Client {
	return &Client{cfg: cfg, buf: buf, handler: handler, version: version, log: log}
}

// Run keeps reconnecting until ctx is cancelled.
func (c *Client) Run(ctx context.Context) {
	backoff := minBackoff
	for ctx.Err() == nil {
		endpoints := rankEndpoints(ctx, c.cfg.Endpoints, c.cfg.Selection)
		for _, ep := range endpoints {
			started := time.Now()
			err := c.session(ctx, ep)
			if ctx.Err() != nil {
				return
			}
			c.log.Warn("connection closed", "endpoint", ep.url, "err", err)
			if time.Since(started) > stableDuration {
				backoff = minBackoff
			}
		}

		sleep := backoff/2 + time.Duration(rand.Int64N(int64(backoff/2)+1))
		c.log.Info("reconnecting", "in", sleep.Round(time.Millisecond))
		select {
		case <-ctx.Done():
			return
		case <-time.After(sleep):
		}
		backoff = min(backoff*2, maxBackoff)
	}
}

func (c *Client) session(ctx context.Context, ep endpoint) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	dialCtx, dialCancel := context.WithTimeout(ctx, dialTimeout)
	defer dialCancel()
	header := http.Header{}
	header.Set("Authorization", "Bearer "+c.cfg.Token)
	header.Set("User-Agent", "acagent/"+c.version)
	conn, _, err := websocket.Dial(dialCtx, ep.url, &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.CloseNow()
	conn.SetReadLimit(maxFrameSize)

	hello := c.handler.HelloInfo()
	hello.AgentVersion = c.version
	hello.AgentTimeUnixMs = time.Now().UnixMilli()
	hello.Endpoint = ep.url
	if ep.rtt < unreachable {
		hello.EndpointRttMs = uint32(ep.rtt.Milliseconds())
	}
	if err := write(ctx, conn, &pb.Envelope{Body: &pb.Envelope_Hello{Hello: hello}}); err != nil {
		return fmt.Errorf("send hello: %w", err)
	}

	first, err := read(ctx, conn)
	if err != nil {
		return fmt.Errorf("read hello ack: %w", err)
	}
	ack := first.GetHelloAck()
	if ack == nil {
		return errors.New("expected hello_ack")
	}
	c.handler.OnHelloAck(ack)
	sentUpTo := uint64(0)
	if ack.GetResumeFromSeq() > 0 {
		sentUpTo = ack.GetResumeFromSeq() - 1
		c.buf.Ack(sentUpTo)
	}
	c.log.Info("connected", "endpoint", ep.url, "rtt", ep.rtt.Round(time.Millisecond), "pending", c.buf.Len())

	var lastPong atomic.Int64
	lastPong.Store(time.Now().UnixNano())
	readErr := make(chan error, 1)
	go func() {
		for {
			env, err := read(ctx, conn)
			if err != nil {
				readErr <- err
				return
			}
			lastPong.Store(time.Now().UnixNano())
			c.handleMessage(env)
		}
	}()

	ping := time.NewTicker(pingInterval)
	defer ping.Stop()
	flush := func() error {
		envs, last := c.buf.After(sentUpTo)
		for _, env := range envs {
			if err := write(ctx, conn, env); err != nil {
				return err
			}
		}
		sentUpTo = last
		return nil
	}
	if err := flush(); err != nil {
		return err
	}

	for {
		select {
		case <-ctx.Done():
			conn.Close(websocket.StatusNormalClosure, "shutdown")
			return ctx.Err()
		case err := <-readErr:
			return err
		case <-c.buf.Notify():
			if err := flush(); err != nil {
				return err
			}
		case <-ping.C:
			if time.Since(time.Unix(0, lastPong.Load())) > pongTimeout {
				return errors.New("pong timeout")
			}
			msg := &pb.Envelope{Body: &pb.Envelope_Ping{Ping: &pb.Ping{AgentTimeUnixMs: time.Now().UnixMilli()}}}
			if err := write(ctx, conn, msg); err != nil {
				return err
			}
		}
	}
}

func (c *Client) handleMessage(env *pb.Envelope) {
	switch body := env.GetBody().(type) {
	case *pb.Envelope_Ack:
		c.buf.Ack(body.Ack.GetUpToSeq())
	case *pb.Envelope_TaskSync:
		c.handler.OnTaskSync(body.TaskSync)
	case *pb.Envelope_SetReportInterval:
		c.handler.OnSetReportInterval(body.SetReportInterval)
	case *pb.Envelope_Pong:
	default:
		c.log.Warn("ignoring unexpected message from server")
	}
}

func write(ctx context.Context, conn *websocket.Conn, env *pb.Envelope) error {
	data, err := proto.Marshal(env)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	return conn.Write(ctx, websocket.MessageBinary, data)
}

func read(ctx context.Context, conn *websocket.Conn) (*pb.Envelope, error) {
	typ, data, err := conn.Read(ctx)
	if err != nil {
		return nil, err
	}
	if typ != websocket.MessageBinary {
		return nil, errors.New("unexpected text frame")
	}
	env := &pb.Envelope{}
	if err := proto.Unmarshal(data, env); err != nil {
		return nil, fmt.Errorf("decode: %w", err)
	}
	return env, nil
}
