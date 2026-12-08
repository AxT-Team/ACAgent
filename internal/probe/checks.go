package probe

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	probing "github.com/prometheus-community/pro-bing"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	maxRedirects    = 5
	maxResponseRead = 64 << 10
)

func runHTTP(ctx context.Context, s *pb.HttpSpec, guard *Guard) Result {
	method := strings.ToUpper(s.GetMethod())
	if method == "" {
		method = http.MethodGet
	}

	var body io.Reader
	if s.GetBody() != "" && method == http.MethodPost {
		body = strings.NewReader(s.GetBody())
	}
	req, err := http.NewRequestWithContext(ctx, method, s.GetUrl(), body)
	if err != nil {
		return failed(err)
	}
	req.Header.Set("User-Agent", "ACAgent-Probe/1")
	for k, v := range s.GetHeaders() {
		if strings.EqualFold(k, "Host") {
			req.Host = v
			continue
		}
		req.Header.Set(k, v)
	}

	dialer := guard.dialer()
	tlsConf := &tls.Config{InsecureSkipVerify: s.GetIgnoreTlsError()} //nolint:gosec // user opt-in
	transport := &http.Transport{
		DialContext:       dialer.DialContext,
		TLSClientConfig:   tlsConf,
		DisableKeepAlives: true,
	}
	if req.Host != "" && req.URL.Scheme == "https" {
		transport.DialTLSContext = pinnedTLS(dialer, tlsConf, originAddr(req.URL), hostOnly(req.Host))
	}
	client := &http.Client{
		Transport: transport,
		CheckRedirect: func(r *http.Request, via []*http.Request) error {
			if !s.GetFollowRedirects() {
				return http.ErrUseLastResponse
			}
			if len(via) >= maxRedirects {
				return errors.New("too many redirects")
			}
			if r.URL.Scheme != "http" && r.URL.Scheme != "https" {
				return errors.New("redirect to unsupported scheme")
			}
			return nil
		},
	}

	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return failed(err)
	}
	defer resp.Body.Close()

	result := Result{StatusCode: uint32(resp.StatusCode)}
	minStatus, maxStatus := statusRange(s.GetExpectStatusMin(), s.GetExpectStatusMax())
	statusOK := result.StatusCode >= minStatus && result.StatusCode <= maxStatus

	keywordOK := true
	if s.GetKeyword() != "" {
		data, _ := io.ReadAll(io.LimitReader(resp.Body, maxResponseRead))
		found := strings.Contains(string(data), s.GetKeyword())
		keywordOK = found != s.GetKeywordInvert()
	}
	result.LatencyMs = elapsedMs(start)

	switch {
	case !statusOK:
		result.Error = fmt.Sprintf("unexpected status %d", resp.StatusCode)
	case !keywordOK:
		result.Error = "keyword check failed"
	default:
		result.OK = true
	}
	return result
}

// pinnedTLS dials like the default transport, except that for the URL's
// own address the certificate is checked against the Host header rather
// than the URL host. This lets a monitor reach one CDN node by its IP and
// still verify the site's certificate.
func pinnedTLS(d *net.Dialer, base *tls.Config, origin, name string) func(context.Context, string, string) (net.Conn, error) {
	return func(ctx context.Context, network, addr string) (net.Conn, error) {
		raw, err := d.DialContext(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		cfg := base.Clone()
		cfg.ServerName = hostOnly(addr)
		if addr == origin {
			cfg.ServerName = name
		}
		conn := tls.Client(raw, cfg)
		if err := conn.HandshakeContext(ctx); err != nil {
			_ = raw.Close()
			return nil, err
		}
		return conn, nil
	}
}

func originAddr(u *url.URL) string {
	port := u.Port()
	if port == "" {
		port = "443"
	}
	return net.JoinHostPort(u.Hostname(), port)
}

func hostOnly(hostport string) string {
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		return h
	}
	return strings.Trim(hostport, "[]")
}

// statusRange fills in an unset bound of the accepted status codes. The
// default is 200–399; with only a minimum, the range ends at 399, or is the
// single code when the minimum is above that (e.g. expecting a 401).
func statusRange(minStatus, maxStatus uint32) (uint32, uint32) {
	switch {
	case minStatus == 0 && maxStatus == 0:
		return 200, 399
	case maxStatus == 0:
		return minStatus, max(minStatus, 399)
	case minStatus == 0:
		return min(maxStatus, 200), maxStatus
	}
	return minStatus, maxStatus
}

func runTCP(ctx context.Context, s *pb.TcpSpec, guard *Guard) Result {
	address := net.JoinHostPort(s.GetHost(), strconv.Itoa(int(s.GetPort())))
	start := time.Now()
	conn, err := guard.dialer().DialContext(ctx, "tcp", address)
	if err != nil {
		return failed(err)
	}
	_ = conn.Close()
	return Result{OK: true, LatencyMs: elapsedMs(start)}
}

func runTLS(ctx context.Context, s *pb.TlsSpec, guard *Guard) Result {
	address := net.JoinHostPort(s.GetHost(), strconv.Itoa(int(s.GetPort())))
	sni := s.GetSni()
	if sni == "" {
		sni = s.GetHost()
	}
	dialer := &tls.Dialer{NetDialer: guard.dialer(), Config: &tls.Config{ServerName: sni}}

	start := time.Now()
	conn, err := dialer.DialContext(ctx, "tcp", address)
	if err != nil {
		return failed(err)
	}
	defer conn.Close()

	state := conn.(*tls.Conn).ConnectionState()
	if len(state.PeerCertificates) == 0 {
		return failed(errors.New("no peer certificate"))
	}
	expire := state.PeerCertificates[0].NotAfter
	result := Result{LatencyMs: elapsedMs(start), CertExpireUnix: expire.Unix()}

	warn := time.Duration(s.GetWarnDays()) * 24 * time.Hour
	if time.Until(expire) < warn {
		result.Error = fmt.Sprintf("certificate expires in %d days", int(time.Until(expire).Hours()/24))
		return result
	}
	result.OK = true
	return result
}

func runICMP(ctx context.Context, s *pb.IcmpSpec, guard *Guard, timeout time.Duration) Result {
	addr, err := guard.resolve(ctx, s.GetHost())
	if err != nil {
		return failed(err)
	}

	pinger, err := probing.NewPinger(addr.String())
	if err != nil {
		return failed(err)
	}
	pinger.Count = int(s.GetCount())
	pinger.Interval = 200 * time.Millisecond
	pinger.Timeout = timeout
	pinger.SetPrivileged(false)

	if err := pinger.RunWithContext(ctx); err != nil {
		return failed(err)
	}
	stats := pinger.Statistics()
	result := Result{
		LatencyMs:  uint32(stats.AvgRtt.Milliseconds()),
		PacketLoss: float32(stats.PacketLoss / 100),
	}
	maxLoss := s.GetMaxLoss()
	if maxLoss <= 0 {
		maxLoss = 0.5
	}
	if stats.PacketsRecv == 0 || result.PacketLoss > maxLoss {
		result.Error = fmt.Sprintf("packet loss %.0f%%", stats.PacketLoss)
		return result
	}
	result.OK = true
	return result
}

func runDNS(ctx context.Context, s *pb.DnsSpec, guard *Guard) Result {
	resolver := net.DefaultResolver
	if s.GetResolver() != "" {
		server := s.GetResolver()
		if _, _, err := net.SplitHostPort(server); err != nil {
			server = net.JoinHostPort(server, "53")
		}
		resolver = &net.Resolver{
			PreferGo: true,
			Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
				return guard.dialer().DialContext(ctx, network, server)
			},
		}
	}

	start := time.Now()
	values, err := lookup(ctx, resolver, strings.ToUpper(s.GetRecordType()), s.GetName())
	if err != nil {
		return failed(err)
	}
	result := Result{LatencyMs: elapsedMs(start)}
	if len(values) == 0 {
		result.Error = "empty answer"
		return result
	}
	if s.GetExpect() != "" && !containsFold(values, s.GetExpect()) {
		result.Error = "answer mismatch: " + strings.Join(values, ",")
		return result
	}
	result.OK = true
	return result
}

func lookup(ctx context.Context, r *net.Resolver, recordType, name string) ([]string, error) {
	var out []string
	switch recordType {
	case "A", "AAAA":
		network := "ip4"
		if recordType == "AAAA" {
			network = "ip6"
		}
		ips, err := r.LookupNetIP(ctx, network, name)
		if err != nil {
			return nil, err
		}
		for _, ip := range ips {
			out = append(out, ip.String())
		}
	case "CNAME":
		cname, err := r.LookupCNAME(ctx, name)
		if err != nil {
			return nil, err
		}
		out = append(out, strings.TrimSuffix(cname, "."))
	case "MX":
		records, err := r.LookupMX(ctx, name)
		if err != nil {
			return nil, err
		}
		for _, mx := range records {
			out = append(out, strings.TrimSuffix(mx.Host, "."))
		}
	case "TXT":
		records, err := r.LookupTXT(ctx, name)
		if err != nil {
			return nil, err
		}
		out = records
	case "NS":
		records, err := r.LookupNS(ctx, name)
		if err != nil {
			return nil, err
		}
		for _, ns := range records {
			out = append(out, strings.TrimSuffix(ns.Host, "."))
		}
	default:
		return nil, errUnknownType
	}
	return out, nil
}

func containsFold(values []string, want string) bool {
	want = strings.TrimSuffix(want, ".")
	for _, v := range values {
		if strings.EqualFold(v, want) {
			return true
		}
	}
	return false
}
