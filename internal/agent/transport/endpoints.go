package transport

import (
	"context"
	"crypto/tls"
	"net"
	"net/url"
	"sort"
	"sync"
	"time"
)

type endpoint struct {
	url string
	rtt time.Duration
}

// rankEndpoints returns endpoints sorted by measured handshake time. With
// "ordered" selection the configured order is kept.
func rankEndpoints(ctx context.Context, urls []string, selection string) []endpoint {
	out := make([]endpoint, len(urls))
	var wg sync.WaitGroup
	for i, u := range urls {
		out[i] = endpoint{url: u}
		if selection != "auto" || len(urls) == 1 {
			continue
		}
		wg.Add(1)
		go func(i int, u string) {
			defer wg.Done()
			out[i].rtt = measure(ctx, u)
		}(i, u)
	}
	wg.Wait()

	if selection == "auto" {
		sort.SliceStable(out, func(a, b int) bool {
			return out[a].rtt < out[b].rtt
		})
	}
	return out
}

const unreachable = time.Hour

// measure dials TCP (and TLS for wss) three times and returns the median.
func measure(ctx context.Context, raw string) time.Duration {
	u, err := url.Parse(raw)
	if err != nil {
		return unreachable
	}
	port := u.Port()
	if port == "" {
		port = "80"
		if u.Scheme == "wss" {
			port = "443"
		}
	}
	addr := net.JoinHostPort(u.Hostname(), port)

	var samples []time.Duration
	for range 3 {
		samples = append(samples, dialOnce(ctx, addr, u.Scheme == "wss", u.Hostname()))
	}
	sort.Slice(samples, func(a, b int) bool {
		return samples[a] < samples[b]
	})
	return samples[1]
}

func dialOnce(ctx context.Context, addr string, useTLS bool, sni string) time.Duration {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	start := time.Now()
	var conn net.Conn
	var err error
	if useTLS {
		d := &tls.Dialer{Config: &tls.Config{ServerName: sni}}
		conn, err = d.DialContext(ctx, "tcp", addr)
	} else {
		var d net.Dialer
		conn, err = d.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return unreachable
	}
	_ = conn.Close()
	return time.Since(start)
}
