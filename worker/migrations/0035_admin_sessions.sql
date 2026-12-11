-- F3: server-side admin session tracking. Additive and idempotent.
-- Only a SHA-256 hash of the cookie nonce is stored, so a database read cannot
-- reconstruct a usable cookie. Rows exist purely to make revocation possible.
CREATE TABLE IF NOT EXISTS admin_sessions (
  id TEXT PRIMARY KEY,
  nonce_hash TEXT NOT NULL UNIQUE,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_reason TEXT,
  ip_hash TEXT,
  user_agent_hash TEXT,
  last_seen_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_nonce ON admin_sessions(nonce_hash);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_active ON admin_sessions(revoked_at, expires_at);
