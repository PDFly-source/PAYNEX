-- Stage 1: Owner profile singleton, idempotency keys (with request_hash), and refresh token reuse history.
-- Additive only, idempotent.

CREATE TABLE IF NOT EXISTS owner_profile (
  id TEXT PRIMARY KEY CHECK(id = 'owner'),
  merchant_id TEXT,
  owner_email TEXT NOT NULL,
  upi_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  collection_enabled INTEGER NOT NULL DEFAULT 0 CHECK(collection_enabled IN (0,1)),
  confirmed_at TEXT,
  daily_cap_minor INTEGER NOT NULL DEFAULT 200000 CHECK(daily_cap_minor > 0),
  monthly_cap_minor INTEGER NOT NULL DEFAULT 2000000 CHECK(monthly_cap_minor > 0),
  max_order_minor INTEGER NOT NULL DEFAULT 200000 CHECK(max_order_minor > 0),
  max_open_orders INTEGER NOT NULL DEFAULT 20 CHECK(max_open_orders BETWEEN 1 AND 100),
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owner_idempotency_keys (
  scope TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL DEFAULT '',
  resource_id TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(scope, key_hash)
);

CREATE TABLE IF NOT EXISTS native_owner_refresh_history (
  token_hash TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  rotated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_native_owner_refresh_history_session
  ON native_owner_refresh_history(session_id, rotated_at);
