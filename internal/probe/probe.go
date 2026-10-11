// Package probe implements the fixed set of availability checks shared by
// acagent and acserver. Tasks are plain data; there is no scripting.
package probe

import (
	"context"
	"time"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type Result struct {
	OK             bool
	LatencyMs      uint32
	StatusCode     uint32
	PacketLoss     float32
	CertExpireUnix int64
	Error          string
}

const maxErrorLen = 256

// Run validates and executes a task. It never panics on bad input.
func Run(ctx context.Context, task *pb.ProbeTask, guard *Guard) Result {
	if err := Validate(task); err != nil {
		return failed(err)
	}

	timeout := time.Duration(task.GetTimeoutS()) * time.Second
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	var result Result
	switch spec := task.GetSpec().(type) {
	case *pb.ProbeTask_Http:
		result = runHTTP(ctx, spec.Http, guard)
	case *pb.ProbeTask_Tcp:
		result = runTCP(ctx, spec.Tcp, guard)
	case *pb.ProbeTask_Icmp:
		result = runICMP(ctx, spec.Icmp, guard, timeout)
	case *pb.ProbeTask_Dns:
		result = runDNS(ctx, spec.Dns, guard)
	case *pb.ProbeTask_Tls:
		result = runTLS(ctx, spec.Tls, guard)
	default:
		result = failed(errUnknownType)
	}

	if len(result.Error) > maxErrorLen {
		result.Error = result.Error[:maxErrorLen]
	}
	return result
}

// ToProto converts a result into its wire form.
func (r Result) ToProto(taskID string, ts time.Time) *pb.ProbeResult {
	return &pb.ProbeResult{
		TaskId:         taskID,
		TsUnixMs:       ts.UnixMilli(),
		Ok:             r.OK,
		LatencyMs:      r.LatencyMs,
		StatusCode:     r.StatusCode,
		PacketLoss:     r.PacketLoss,
		CertExpireUnix: r.CertExpireUnix,
		Error:          r.Error,
	}
}

func failed(err error) Result {
	return Result{OK: false, Error: err.Error()}
}

func elapsedMs(start time.Time) uint32 {
	return uint32(time.Since(start).Milliseconds())
}
