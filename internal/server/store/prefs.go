package store

import (
	"context"
	"database/sql"
	"errors"
)

// Pref returns a user's stored preference document (raw JSON).
func (s *Store) Pref(ctx context.Context, userID int64, key string) ([]byte, error) {
	var v string
	err := s.db.QueryRowContext(ctx, `SELECT value FROM user_prefs WHERE user_id = ? AND key = ?`, userID, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return []byte(v), err
}

// SetPref stores a user's preference document, replacing any previous one.
func (s *Store) SetPref(ctx context.Context, userID int64, key string, value []byte) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO user_prefs (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
		userID, key, string(value), nowMs())
	return err
}
