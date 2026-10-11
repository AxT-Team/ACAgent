package probe

import (
	"context"
	"fmt"
	"net"
	"net/netip"
	"syscall"
	"time"
)

// Guard blocks probes to locally denied networks. A nil Guard allows all.
type Guard struct {
	Deny []netip.Prefix
}

func NewGuard(cidrs []string) (*Guard, error) {
	g := &Guard{}
	for _, c := range cidrs {
		p, err := netip.ParsePrefix(c)
		if err != nil {
			return nil, fmt.Errorf("invalid cidr %q: %w", c, err)
		}
		g.Deny = append(g.Deny, p)
	}
	return g, nil
}

func (g *Guard) allowed(addr netip.Addr) bool {
	if g == nil {
		return true
	}
	addr = addr.Unmap()
	for _, p := range g.Deny {
		if p.Contains(addr) {
			return false
		}
	}
	return true
}

// dialer returns a net.Dialer that refuses connections to denied IPs,
// checked after DNS resolution so hostnames cannot bypass it.
func (g *Guard) dialer() *net.Dialer {
	return &net.Dialer{
		Timeout: 10 * time.Second,
		Control: func(network, address string, _ syscall.RawConn) error {
			ap, err := netip.ParseAddrPort(address)
			if err != nil {
				return err
			}
			if !g.allowed(ap.Addr()) {
				return errRejected
			}
			return nil
		},
	}
}

func (g *Guard) resolve(ctx context.Context, host string) (netip.Addr, error) {
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return netip.Addr{}, err
	}
	if len(addrs) == 0 {
		return netip.Addr{}, fmt.Errorf("no address for %s", host)
	}
	if !g.allowed(addrs[0]) {
		return netip.Addr{}, errRejected
	}
	return addrs[0], nil
}
