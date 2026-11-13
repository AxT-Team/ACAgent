package store

import (
	"context"
	"database/sql"
	"errors"
)

// APIKey is a long-lived bearer credential for the REST API. Only a hash of
// the secret is stored; Prefix is kept so keys can be told apart.
type APIKey struct {
	ID         int64  `json:"id"`
	UserID     int64  `json:"user_id"`
	Username   string `json:"username"`
	Name       string `json:"name"`
	Prefix     string `json:"prefix"`
	ExpiresAt  int64  `json:"expires_at"`
	LastUsedAt int64  `json:"last_used_at"`
	CreatedAt  int64  `json:"created_at"`
}

// ListAPIKeys returns the keys of one account, or of every account when
// userID is 0.
func (s *Store) ListAPIKeys(ctx context.Context, userID int64) ([]*APIKey, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT k.id, k.user_id, u.username, k.name, k.prefix, k.expires_at, k.last_used_at, k.created_at
		FROM api_keys k JOIN users u ON u.id = k.user_id
		WHERE ? = 0 OR k.user_id = ? ORDER BY k.id DESC`, userID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*APIKey{}
	for rows.Next() {
		k := &APIKey{}
		if err := rows.Scan(&k.ID, &k.UserID, &k.Username, &k.Name, &k.Prefix, &k.ExpiresAt, &k.LastUsedAt, &k.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (s *Store) CreateAPIKey(ctx context.Context, k *APIKey, keyHash string) error {
	k.CreatedAt = nowMs()
	res, err := s.db.ExecContext(ctx, `
		INSERT INTO api_keys (user_id, name, prefix, key_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		k.UserID, k.Name, k.Prefix, keyHash, k.ExpiresAt, k.CreatedAt)
	if err != nil {
		return err
	}
	k.ID, _ = res.LastInsertId()
	return nil
}

// DeleteAPIKey revokes a key. With a non-zero ownerID only that account's
// key is deleted, so a viewer cannot revoke someone else's key.
func (s *Store) DeleteAPIKey(ctx context.Context, id, ownerID int64) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM api_keys WHERE id = ? AND (? = 0 OR user_id = ?)`, id, ownerID, ownerID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// APIKeyUser resolves an unexpired key to its owner and records the use.
func (s *Store) APIKeyUser(ctx context.Context, keyHash string) (*User, error) {
	u := &User{}
	var keyID, lastUsed int64
	now := nowMs()
	err := s.db.QueryRowContext(ctx, `
		SELECT u.id, u.username, u.role, k.id, k.last_used_at FROM api_keys k JOIN users u ON u.id = k.user_id
		WHERE k.key_hash = ? AND (k.expires_at = 0 OR k.expires_at > ?)`, keyHash, now).
		Scan(&u.ID, &u.Username, &u.Role, &keyID, &lastUsed)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	// a minute of resolution is plenty and keeps hot keys from writing on every call
	if now-lastUsed > 60_000 {
		_, _ = s.db.ExecContext(ctx, `UPDATE api_keys SET last_used_at = ? WHERE id = ?`, now, keyID)
	}
	return u, nil
}
