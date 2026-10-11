package collector

import (
	"bytes"
	"os"
)

// countConnections reads /proc/net directly; it is much cheaper than
// resolving per-process sockets.
func countConnections() (uint32, uint32) {
	tcp := countLines("/proc/net/tcp") + countLines("/proc/net/tcp6")
	udp := countLines("/proc/net/udp") + countLines("/proc/net/udp6")
	return tcp, udp
}

func countLines(path string) uint32 {
	data, err := os.ReadFile(path)
	if err != nil {
		return 0
	}
	n := bytes.Count(data, []byte{'\n'})
	if n > 0 {
		n-- // header line
	}
	return uint32(n)
}
