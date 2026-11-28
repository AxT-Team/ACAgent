package buffer

import (
	"testing"
	"time"

	pb "github.com/AxT-Team/ACAgent/proto/acagentv1"
)

func push(b *Buffer, n int) []uint64 {
	seqs := make([]uint64, n)
	for i := range seqs {
		seqs[i] = b.NextSeq()
		b.Push(seqs[i], &pb.Envelope{})
	}
	return seqs
}

func TestAckAndReplay(t *testing.T) {
	b := New(100, time.Hour)
	seqs := push(b, 5)
	for i := 1; i < len(seqs); i++ {
		if seqs[i] <= seqs[i-1] {
			t.Fatal("sequence numbers must increase")
		}
	}
	select {
	case <-b.Notify():
	default:
		t.Error("push must notify the sender")
	}

	envs, last := b.After(seqs[1])
	if len(envs) != 3 || last != seqs[4] {
		t.Errorf("After: %d items, last %d", len(envs), last)
	}
	b.Ack(seqs[2])
	if b.Len() != 2 {
		t.Errorf("Ack left %d items, want 2", b.Len())
	}
	// after a reconnect everything unacknowledged is sent again
	if envs, _ := b.After(0); len(envs) != 2 {
		t.Errorf("replay: %d items, want 2", len(envs))
	}
	if envs, last := b.After(seqs[4]); len(envs) != 0 || last != seqs[4] {
		t.Error("nothing is pending after the last sequence number")
	}
}

func TestLimits(t *testing.T) {
	b := New(3, time.Hour)
	seqs := push(b, 5)
	if b.Len() != 3 {
		t.Fatalf("len %d, want 3", b.Len())
	}
	if envs, _ := b.After(0); len(envs) != 3 {
		t.Error("the newest items must be kept")
	}
	b.Ack(seqs[2])
	if b.Len() != 2 {
		t.Error("the oldest items must be the ones dropped")
	}
	if d := b.TakeDropped(); d != 2 {
		t.Errorf("dropped %d, want 2", d)
	}
	if d := b.TakeDropped(); d != 0 {
		t.Error("TakeDropped must reset the counter")
	}

	old := New(100, 20*time.Millisecond)
	push(old, 2)
	time.Sleep(40 * time.Millisecond)
	push(old, 1)
	if old.Len() != 1 || old.TakeDropped() != 2 {
		t.Error("items older than max_age must be dropped")
	}
}

func TestSeqSurvivesRestart(t *testing.T) {
	first := New(10, time.Hour)
	last := push(first, 3)[2]
	time.Sleep(time.Millisecond)
	if next := New(10, time.Hour).NextSeq(); next <= last {
		t.Errorf("a restarted agent reused sequence %d (last was %d)", next, last)
	}
}
