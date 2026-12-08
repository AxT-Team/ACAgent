package monitor

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/AxT-Team/ACAgent/internal/probe"
	"github.com/AxT-Team/ACAgent/internal/server/store"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

var Types = []string{"http", "tcp", "icmp", "dns", "tls", "push"}

// ToTask converts a stored monitor into a probe task. Push monitors have no
// task because they are passive.
func ToTask(m *store.Monitor) (*pb.ProbeTask, error) {
	s := m.Spec
	task := &pb.ProbeTask{
		Id:        strconv.FormatInt(m.ID, 10),
		IntervalS: m.IntervalS,
		TimeoutS:  m.TimeoutS,
	}
	switch m.Type {
	case "http":
		task.Spec = &pb.ProbeTask_Http{Http: &pb.HttpSpec{
			Url: s.URL, Method: s.Method, Headers: s.Headers, Body: s.Body,
			ExpectStatusMin: s.ExpectStatusMin, ExpectStatusMax: s.ExpectStatusMax,
			Keyword: s.Keyword, KeywordInvert: s.KeywordInvert,
			IgnoreTlsError: s.IgnoreTLSError, FollowRedirects: s.FollowRedirects,
		}}
	case "tcp":
		task.Spec = &pb.ProbeTask_Tcp{Tcp: &pb.TcpSpec{Host: s.Host, Port: s.Port}}
	case "icmp":
		count := s.Count
		if count == 0 {
			count = 3
		}
		task.Spec = &pb.ProbeTask_Icmp{Icmp: &pb.IcmpSpec{Host: s.Host, Count: count, MaxLoss: s.MaxLoss}}
	case "dns":
		task.Spec = &pb.ProbeTask_Dns{Dns: &pb.DnsSpec{
			Name: s.Name, RecordType: strings.ToUpper(s.RecordType), Resolver: s.Resolver, Expect: s.Expect,
		}}
	case "tls":
		port := s.Port
		if port == 0 {
			port = 443
		}
		warn := s.WarnDays
		if warn == 0 {
			warn = 14
		}
		task.Spec = &pb.ProbeTask_Tls{Tls: &pb.TlsSpec{Host: s.Host, Port: port, Sni: s.SNI, WarnDays: warn}}
	default:
		return nil, errors.New("monitor type has no probe task")
	}
	return task, nil
}

// Limits for fields that only the server checks.
const (
	MaxRetries  = 10
	MaxWarnDays = 365
)

// Validate checks a monitor before it is saved.
func Validate(m *store.Monitor) error {
	if strings.TrimSpace(m.Name) == "" {
		return errors.New("name is required")
	}
	if m.IntervalS < probe.MinIntervalS {
		m.IntervalS = probe.MinIntervalS
	}
	if m.TimeoutS == 0 {
		m.TimeoutS = 10
	}
	if m.Retries < 0 || m.Retries > MaxRetries {
		return fmt.Errorf("重试次数为 0–%d", MaxRetries)
	}
	if m.Spec.WarnDays > MaxWarnDays {
		return fmt.Errorf("提前告警天数最多 %d 天", MaxWarnDays)
	}
	if m.Executor == "" {
		m.Executor = "server"
	}
	if m.Type == "push" {
		m.Executor = "server"
		return nil
	}
	task, err := ToTask(m)
	if err != nil {
		return err
	}
	return probe.Validate(task)
}
