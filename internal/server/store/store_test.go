package store

import (
	"context"
	"slices"
	"testing"
)

// Rules saved before channels became mandatory for notifications keep
// reaching the channels they used to.
func TestChannelMigrationKeepsOldRulesNotifying(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ctx := context.Background()
	a := &Channel{Name: "a", Type: "telegram", Config: map[string]string{}, Enabled: true}
	b := &Channel{Name: "b", Type: "smtp", Config: map[string]string{}, Enabled: true}
	for _, c := range []*Channel{a, b} {
		if err := s.SaveChannel(ctx, c); err != nil {
			t.Fatal(err)
		}
	}
	all := &AlertRule{Name: "all", Kind: "offline", Enabled: true}
	one := &AlertRule{Name: "one", Kind: "offline", Enabled: true, ChannelIDs: []int64{b.ID}}
	for _, r := range []*AlertRule{all, one} {
		if err := s.SaveAlertRule(ctx, r); err != nil {
			t.Fatal(err)
		}
	}

	if _, err := s.db.ExecContext(ctx, migrations[len(migrations)-2]); err != nil { // the channel migration
		t.Fatal(err)
	}
	rules, err := s.ListAlertRules(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rules {
		want := []int64{b.ID}
		if r.Name == "all" {
			want = []int64{a.ID, b.ID}
		}
		if !slices.Equal(r.ChannelIDs, want) {
			t.Errorf("rule %s: channels %v, want %v", r.Name, r.ChannelIDs, want)
		}
	}
}
