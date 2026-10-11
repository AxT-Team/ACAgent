// Package buffer keeps unacknowledged reports in memory so they can be
// replayed after a reconnect.
package buffer

import (
	"sync"
	"time"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

type item struct {
	seq     uint64
	addedAt time.Time
	env     *pb.Envelope
}

type Buffer struct {
	mu       sync.Mutex
	items    []item
	nextSeq  uint64
	maxItems int
	maxAge   time.Duration
	dropped  uint64
	notify   chan struct{}
}

// New starts sequence numbers from the current time in microseconds so a
// restarted agent never reuses a sequence number the server already saw.
func New(maxItems int, maxAge time.Duration) *Buffer {
	return &Buffer{
		nextSeq:  uint64(time.Now().UnixMicro()),
		maxItems: maxItems,
		maxAge:   maxAge,
		notify:   make(chan struct{}, 1),
	}
}

// NextSeq reserves a sequence number for a new report.
func (b *Buffer) NextSeq() uint64 {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.nextSeq++
	return b.nextSeq
}

func (b *Buffer) Push(seq uint64, env *pb.Envelope) {
	b.mu.Lock()
	b.items = append(b.items, item{seq: seq, addedAt: time.Now(), env: env})
	b.trimLocked()
	b.mu.Unlock()

	select {
	case b.notify <- struct{}{}:
	default:
	}
}

// Notify fires when new items are pushed.
func (b *Buffer) Notify() <-chan struct{} {
	return b.notify
}

// Ack drops every item with seq <= upTo.
func (b *Buffer) Ack(upTo uint64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	i := 0
	for i < len(b.items) && b.items[i].seq <= upTo {
		i++
	}
	b.items = b.items[i:]
}

// After returns items with seq > afterSeq, in order.
func (b *Buffer) After(afterSeq uint64) ([]*pb.Envelope, uint64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.trimLocked()
	var out []*pb.Envelope
	last := afterSeq
	for _, it := range b.items {
		if it.seq > afterSeq {
			out = append(out, it.env)
			last = it.seq
		}
	}
	return out, last
}

// TakeDropped returns and resets the number of discarded items.
func (b *Buffer) TakeDropped() uint64 {
	b.mu.Lock()
	defer b.mu.Unlock()
	d := b.dropped
	b.dropped = 0
	return d
}

func (b *Buffer) Len() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.items)
}

func (b *Buffer) trimLocked() {
	cutoff := time.Now().Add(-b.maxAge)
	drop := 0
	for drop < len(b.items) && b.items[drop].addedAt.Before(cutoff) {
		drop++
	}
	if over := len(b.items) - drop - b.maxItems; over > 0 {
		drop += over
	}
	if drop > 0 {
		b.items = b.items[drop:]
		b.dropped += uint64(drop)
	}
}
