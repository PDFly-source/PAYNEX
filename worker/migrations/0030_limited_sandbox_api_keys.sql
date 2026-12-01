-- Sandbox credentials are isolated from live api_keys and cannot authorise live collection.
CREATE TABLE IF NOT EXISTS sandbox_api_keys (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT 'LocalProof sandbox',
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sandbox_api_keys_merchant_active
  ON sandbox_api_keys(merchant_id, revoked_at, created_at DESC);
