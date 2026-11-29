-- Phase 3 foundation: portable checkout sessions, secure BYOK onboarding and optional UPI unique-paise offsets.
-- Defaults are disabled. No provider credentials are activated by this migration.
ALTER TABLE transactions ADD COLUMN base_amount_minor INTEGER;
ALTER TABLE transactions ADD COLUMN unique_paise_offset_minor INTEGER NOT NULL DEFAULT 0 CHECK(unique_paise_offset_minor BETWEEN 0 AND 9);

CREATE TABLE IF NOT EXISTS merchant_checkout_preferences (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  unique_paise_enabled INTEGER NOT NULL DEFAULT 0 CHECK(unique_paise_enabled IN (0,1)),
  max_offset_paise INTEGER NOT NULL DEFAULT 3 CHECK(max_offset_paise BETWEEN 1 AND 9),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS merchant_unique_paise_slots (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  offset_paise INTEGER NOT NULL CHECK(offset_paise BETWEEN 1 AND 9),
  transaction_id TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(merchant_id,base_amount_minor,offset_paise)
);
CREATE INDEX IF NOT EXISTS idx_unique_paise_slots_expiry ON merchant_unique_paise_slots(expires_at);

CREATE TABLE IF NOT EXISTS checkout_sessions (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_merchant ON checkout_sessions(merchant_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_expiry ON checkout_sessions(expires_at);

CREATE TABLE IF NOT EXISTS merchant_provider_connections (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  provider_code TEXT NOT NULL CHECK(provider_code IN ('paytm','phonepe','razorpay','cashfree')),
  credentials_encrypted TEXT NOT NULL,
  public_config_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','disabled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id,provider_code)
);
CREATE INDEX IF NOT EXISTS idx_provider_connections_merchant ON merchant_provider_connections(merchant_id,status);
