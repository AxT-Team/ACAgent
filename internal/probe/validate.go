package probe

import (
	"errors"
	"fmt"
	"net/url"
	"strings"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

const (
	MinIntervalS  = 20
	MaxTimeoutS   = 30
	maxHTTPBody   = 4 << 10
	maxHeaderSize = 4 << 10
)

var (
	errUnknownType = errors.New("unknown probe type")
	errDenied      = errors.New("address blocked by deny_cidrs")
)

var allowedMethods = map[string]bool{"GET": true, "HEAD": true, "POST": true}

var allowedRecordTypes = map[string]bool{
	"A": true, "AAAA": true, "CNAME": true, "MX": true, "TXT": true, "NS": true,
}

// Validate checks that a task only uses supported types and bounded params.
func Validate(task *pb.ProbeTask) error {
	if task == nil {
		return errors.New("nil task")
	}
	if task.GetIntervalS() < MinIntervalS {
		return fmt.Errorf("interval must be >= %ds", MinIntervalS)
	}
	if task.GetTimeoutS() < 1 || task.GetTimeoutS() > MaxTimeoutS {
		return fmt.Errorf("timeout must be 1..%ds", MaxTimeoutS)
	}

	switch spec := task.GetSpec().(type) {
	case *pb.ProbeTask_Http:
		return validateHTTP(spec.Http)
	case *pb.ProbeTask_Tcp:
		return validateHostPort(spec.Tcp.GetHost(), spec.Tcp.GetPort())
	case *pb.ProbeTask_Icmp:
		return validateICMP(spec.Icmp)
	case *pb.ProbeTask_Dns:
		return validateDNS(spec.Dns)
	case *pb.ProbeTask_Tls:
		return validateHostPort(spec.Tls.GetHost(), spec.Tls.GetPort())
	default:
		return errUnknownType
	}
}

func validateHTTP(s *pb.HttpSpec) error {
	u, err := url.Parse(s.GetUrl())
	if err != nil {
		return fmt.Errorf("invalid url: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errors.New("url scheme must be http or https")
	}
	if u.Host == "" {
		return errors.New("url host is empty")
	}
	method := strings.ToUpper(s.GetMethod())
	if method != "" && !allowedMethods[method] {
		return errors.New("method must be GET, HEAD or POST")
	}
	if len(s.GetBody()) > maxHTTPBody {
		return errors.New("request body too large")
	}
	if lo, hi := s.GetExpectStatusMin(), s.GetExpectStatusMax(); lo > 599 || hi > 599 || (hi != 0 && lo > hi) {
		return errors.New("expected status must be a range within 100..599")
	}
	headerSize := 0
	for k, v := range s.GetHeaders() {
		headerSize += len(k) + len(v)
		if strings.ContainsAny(k+v, "\r\n") {
			return errors.New("header contains newline")
		}
		if !validHeaderName(k) {
			return fmt.Errorf("invalid header name %q", k)
		}
		if reservedHeaders[strings.ToLower(k)] {
			return fmt.Errorf("header %s cannot be set", k)
		}
		if strings.EqualFold(k, "Host") && (v == "" || strings.ContainsAny(v, " \t/?#@")) {
			return errors.New("invalid Host header")
		}
	}
	if headerSize > maxHeaderSize {
		return errors.New("headers too large")
	}
	return nil
}

func validateHostPort(host string, port uint32) error {
	if host == "" || len(host) > 253 {
		return errors.New("invalid host")
	}
	if port == 0 || port > 65535 {
		return errors.New("invalid port")
	}
	return nil
}

func validateICMP(s *pb.IcmpSpec) error {
	if s.GetHost() == "" || len(s.GetHost()) > 253 {
		return errors.New("invalid host")
	}
	if s.GetCount() < 1 || s.GetCount() > 10 {
		return errors.New("count must be 1..10")
	}
	return nil
}

func validateDNS(s *pb.DnsSpec) error {
	if s.GetName() == "" || len(s.GetName()) > 253 {
		return errors.New("invalid name")
	}
	if !allowedRecordTypes[strings.ToUpper(s.GetRecordType())] {
		return errors.New("unsupported record type")
	}
	return nil
}

// reservedHeaders are managed by the HTTP client itself.
var reservedHeaders = map[string]bool{
	"connection": true, "content-length": true, "keep-alive": true, "proxy-connection": true,
	"te": true, "trailer": true, "transfer-encoding": true, "upgrade": true,
}

func validHeaderName(k string) bool {
	if k == "" {
		return false
	}
	for _, c := range k {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || strings.ContainsRune("!#$%&'*+-.^_`|~", c)) {
			return false
		}
	}
	return true
}
