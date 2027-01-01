-- Stage 1.5: PAYNEX gateway (owner-only personal UPI).
-- Additive only. Apply once, before deploying worker code that routes
-- /api/v1/gateway/*, /api/v1/owner/gateway/* and /c/:token.
-- NOTE: SQLite has no ADD COLUMN IF NOT EXISTS, so re-running this file
-- fails on the ALTER TABLE statements. Guard with pragma_table_info in the
-- deploy workflow if a re-run is ever needed (same pattern as 0042/0043).
-- Honesty invariants unchanged: orders stay pending -> observed_paid ->
-- confirmed (owner attested), bank_verified stays 0, publishable keys can
-- never create/confirm orders or set amounts.

CREATE TABLE IF NOT EXISTS gateway_apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  allowed_origins_json TEXT NOT NULL DEFAULT '[]',
  return_urls_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- API keys: only sha256(full key) is stored (key_hash). The full key
-- (pk_test_<16hex>_<43 b64url> / sk_live_...) is shown exactly once.
CREATE TABLE IF NOT EXISTS gateway_api_keys (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES gateway_apps(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('publishable','secret')),
  mode TEXT NOT NULL CHECK(mode IN ('test','live')),
  scopes_json TEXT NOT NULL DEFAULT '[]',
  key_id TEXT NOT NULL UNIQUE,
  key_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  last4 TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_gateway_api_keys_app
  ON gateway_api_keys(app_id, kind, mode, created_at DESC);

-- One webhook endpoint per app+mode. secret_encrypted is AES-GCM
-- (iv || ciphertext, base64) under env.WEBHOOK_ENCRYPTION_KEY, the same
-- packing index.js uses. The whsec_ secret is shown once on create/rotate.
CREATE TABLE IF NOT EXISTS gateway_webhook_endpoints (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES gateway_apps(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK(mode IN ('test','live')),
  url TEXT NOT NULL,
  secret_encrypted TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '["order.confirmed"]',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(app_id, mode)
);

CREATE TABLE IF NOT EXISTS gateway_webhook_events (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES gateway_apps(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(order_id, event_type)
);

CREATE INDEX IF NOT EXISTS idx_gateway_webhook_events_app
  ON gateway_webhook_events(app_id, created_at DESC);

-- One delivery row per event+endpoint, updated in place per attempt.
-- status: queued | delivering | delivered | failed | dead
CREATE TABLE IF NOT EXISTS gateway_webhook_deliveries (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES gateway_webhook_events(id) ON DELETE CASCADE,
  endpoint_id TEXT NOT NULL REFERENCES gateway_webhook_endpoints(id) ON DELETE CASCADE,
  attempt INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','delivering','delivered','failed','dead')),
  response_status INTEGER,
  next_retry_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(event_id, endpoint_id)
);

CREATE INDEX IF NOT EXISTS idx_gateway_webhook_deliveries_due
  ON gateway_webhook_deliveries(status, next_retry_at);

-- Gateway columns on the existing owner_orders table. Existing rows are
-- live owner orders (mode defaults to 'live', app_id NULL).
ALTER TABLE owner_orders ADD COLUMN app_id TEXT;
ALTER TABLE owner_orders ADD COLUMN mode TEXT NOT NULL DEFAULT 'live' CHECK(mode IN ('test','live'));
ALTER TABLE owner_orders ADD COLUMN receipt TEXT;
ALTER TABLE owner_orders ADD COLUMN metadata_json TEXT;
ALTER TABLE owner_orders ADD COLUMN return_url TEXT;
ALTER TABLE owner_orders ADD COLUMN cancel_url TEXT;
ALTER TABLE owner_orders ADD COLUMN checkout_token_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_orders_app_receipt
  ON owner_orders(app_id, receipt)
  WHERE receipt IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_owner_orders_checkout_token_hash
  ON owner_orders(checkout_token_hash);

CREATE INDEX IF NOT EXISTS idx_owner_orders_app_mode_status
  ON owner_orders(app_id, mode, status, created_at DESC);
