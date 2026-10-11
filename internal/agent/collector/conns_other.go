//go:build !linux

package collector

import (
	"github.com/shirou/gopsutil/v4/net"
)

func countConnections() (uint32, uint32) {
	tcp, _ := net.Connections("tcp")
	udp, _ := net.Connections("udp")
	return uint32(len(tcp)), uint32(len(udp))
}
