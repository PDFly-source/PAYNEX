-- Native Owner app sessions. Store only SHA-256 token hashes; never persist replayable credentials.
CREATE TABLE IF NOT EXISTS native_owner_sessions (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  auth_method TEXT NOT NULL CHECK (auth_method IN ('admin_key','google')),
  access_token_hash TEXT NOT NULL UNIQUE,
  access_expires_at INTEGER NOT NULL,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  device_label TEXT,
  revoked_at INTEGER,
  revoke_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_native_owner_sessions_active
  ON native_owner_sessions(access_expires_at, refresh_expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_native_owner_sessions_owner
  ON native_owner_sessions(owner_email, created_at);

CREATE TABLE IF NOT EXISTS native_owner_google_nonces (
  nonce_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_native_owner_google_nonces_expiry
  ON native_owner_google_nonces(expires_at);
