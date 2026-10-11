// Package collector gathers host metrics. It only reads system statistics;
// it never reports process command lines or environment.
package collector

import (
	"context"
	"path/filepath"
	"time"

	"github.com/shirou/gopsutil/v4/cpu"
	"github.com/shirou/gopsutil/v4/disk"
	"github.com/shirou/gopsutil/v4/host"
	"github.com/shirou/gopsutil/v4/load"
	"github.com/shirou/gopsutil/v4/mem"
	"github.com/shirou/gopsutil/v4/net"
	"github.com/shirou/gopsutil/v4/process"
	"github.com/shirou/gopsutil/v4/sensors"

	"github.com/AxT-Team/ACAgent/internal/agent/config"
	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

var ignoredFsTypes = map[string]bool{
	"tmpfs": true, "devtmpfs": true, "overlay": true, "squashfs": true,
	"proc": true, "sysfs": true, "cgroup": true, "cgroup2": true, "autofs": true,
	"devpts": true, "nsfs": true, "fuse.lxcfs": true, "tracefs": true, "debugfs": true,
}

type Collector struct {
	cfg config.Collect

	lastAt      time.Time
	lastNetIn   uint64
	lastNetOut  uint64
	lastDiskRd  uint64
	lastDiskWr  uint64
	initialized bool
}

func New(cfg config.Collect) *Collector {
	return &Collector{cfg: cfg}
}

func (c *Collector) HostInfo(ctx context.Context) *pb.HostInfo {
	info := &pb.HostInfo{}
	if h, err := host.InfoWithContext(ctx); err == nil {
		info.Hostname = h.Hostname
		info.Os = h.OS
		info.Platform = h.Platform + " " + h.PlatformVersion
		info.Kernel = h.KernelVersion
		info.Arch = h.KernelArch
		info.Virtualization = h.VirtualizationSystem
		info.BootTimeUnix = int64(h.BootTime)
	}
	if cpus, err := cpu.InfoWithContext(ctx); err == nil && len(cpus) > 0 {
		info.CpuModel = cpus[0].ModelName
	}
	if n, err := cpu.CountsWithContext(ctx, true); err == nil {
		info.CpuCores = uint32(n)
	}
	if vm, err := mem.VirtualMemoryWithContext(ctx); err == nil {
		info.MemTotal = vm.Total
	}
	if sw, err := mem.SwapMemoryWithContext(ctx); err == nil {
		info.SwapTotal = sw.Total
	}
	for _, d := range c.disks(ctx) {
		info.DiskTotal += d.Total
	}
	return info
}

func (c *Collector) Sample(ctx context.Context) *pb.MetricSample {
	now := time.Now()
	s := &pb.MetricSample{TsUnixMs: now.UnixMilli()}

	if p, err := cpu.PercentWithContext(ctx, 0, false); err == nil && len(p) > 0 {
		s.CpuPercent = float32(p[0])
	}
	if l, err := load.AvgWithContext(ctx); err == nil {
		s.Load1, s.Load5, s.Load15 = float32(l.Load1), float32(l.Load5), float32(l.Load15)
	}
	if vm, err := mem.VirtualMemoryWithContext(ctx); err == nil {
		s.MemUsed = vm.Total - vm.Available
	}
	if sw, err := mem.SwapMemoryWithContext(ctx); err == nil {
		s.SwapUsed = sw.Used
	}

	s.Disks = c.disks(ctx)
	for _, d := range s.Disks {
		s.DiskUsed += d.Used
	}

	netIn, netOut := c.netTotals(ctx)
	diskRd, diskWr := c.diskIO(ctx)
	s.NetInTotal, s.NetOutTotal = netIn, netOut
	if c.initialized {
		secs := now.Sub(c.lastAt).Seconds()
		if secs > 0 {
			s.NetInBps = rate(netIn, c.lastNetIn, secs)
			s.NetOutBps = rate(netOut, c.lastNetOut, secs)
			s.DiskReadBps = rate(diskRd, c.lastDiskRd, secs)
			s.DiskWriteBps = rate(diskWr, c.lastDiskWr, secs)
		}
	}
	c.lastAt, c.lastNetIn, c.lastNetOut = now, netIn, netOut
	c.lastDiskRd, c.lastDiskWr = diskRd, diskWr
	c.initialized = true

	s.TcpConns, s.UdpConns = countConnections()
	if pids, err := process.PidsWithContext(ctx); err == nil {
		s.ProcessCount = uint32(len(pids))
	}
	if up, err := host.UptimeWithContext(ctx); err == nil {
		s.UptimeSeconds = up
	}
	s.Temperatures = temperatures(ctx)
	return s
}

func (c *Collector) disks(ctx context.Context) []*pb.DiskUsage {
	parts, err := disk.PartitionsWithContext(ctx, false)
	if err != nil {
		return nil
	}
	seen := map[string]bool{}
	var out []*pb.DiskUsage
	for _, p := range parts {
		if ignoredFsTypes[p.Fstype] || seen[p.Device] || matchAny(c.cfg.ExcludeMountpoints, p.Mountpoint) {
			continue
		}
		u, err := disk.UsageWithContext(ctx, p.Mountpoint)
		if err != nil || u.Total == 0 {
			continue
		}
		seen[p.Device] = true
		out = append(out, &pb.DiskUsage{Mountpoint: p.Mountpoint, Used: u.Used, Total: u.Total})
	}
	return out
}

func (c *Collector) netTotals(ctx context.Context) (uint64, uint64) {
	counters, err := net.IOCountersWithContext(ctx, true)
	if err != nil {
		return 0, 0
	}
	var in, out uint64
	for _, n := range counters {
		if matchAny(c.cfg.ExcludeInterfaces, n.Name) {
			continue
		}
		in += n.BytesRecv
		out += n.BytesSent
	}
	return in, out
}

func (c *Collector) diskIO(ctx context.Context) (uint64, uint64) {
	counters, err := disk.IOCountersWithContext(ctx)
	if err != nil {
		return 0, 0
	}
	var rd, wr uint64
	for _, d := range counters {
		rd += d.ReadBytes
		wr += d.WriteBytes
	}
	return rd, wr
}

func temperatures(ctx context.Context) []*pb.Temperature {
	temps, err := sensors.TemperaturesWithContext(ctx)
	if err != nil && len(temps) == 0 {
		return nil
	}
	var out []*pb.Temperature
	for _, t := range temps {
		if t.Temperature <= 0 || len(out) >= 8 {
			continue
		}
		out = append(out, &pb.Temperature{Sensor: t.SensorKey, Celsius: float32(t.Temperature)})
	}
	return out
}

func rate(cur, prev uint64, secs float64) uint64 {
	if cur < prev {
		return 0
	}
	return uint64(float64(cur-prev) / secs)
}

func matchAny(patterns []string, name string) bool {
	for _, p := range patterns {
		if ok, _ := filepath.Match(p, name); ok {
			return true
		}
	}
	return false
}
