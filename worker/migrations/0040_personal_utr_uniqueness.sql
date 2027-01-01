-- Stage 1: Owner orders (exact amount, zero paise offset), UTR uniqueness & quarantine.
-- Additive only, idempotent. Never silently deletes duplicate UTR rows.

CREATE TABLE IF NOT EXISTS owner_orders (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  offset_paise INTEGER NOT NULL DEFAULT 0 CHECK(offset_paise = 0),
  payable_amount_minor INTEGER NOT NULL CHECK(payable_amount_minor > 0 AND payable_amount_minor = base_amount_minor),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  note TEXT,
  customer_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','observed_paid','confirmed','rejected','expired','cancelled')),
  utr_hash TEXT,
  utr_masked TEXT,
  observation_id TEXT,
  observed_at TEXT,
  confirmed_at TEXT,
  confirmed_by TEXT,
  rejected_at TEXT,
  rejection_reason TEXT,
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_orders_merchant_status
  ON owner_orders(merchant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_owner_orders_expiry
  ON owner_orders(expires_at);

-- W3: Unique partial index on (merchant_id, utr_hash) for confirmed orders and observations.
CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_orders_merchant_utr_confirmed
  ON owner_orders(merchant_id, utr_hash)
  WHERE utr_hash IS NOT NULL AND status = 'confirmed';

CREATE UNIQUE INDEX IF NOT EXISTS idx_localproof_observations_merchant_utr
  ON localproof_observations(merchant_id, utr_hash)
  WHERE utr_hash IS NOT NULL;

-- Pre-migration duplicate scan quarantine & runtime duplicate-UTR review queue.
CREATE TABLE IF NOT EXISTS utr_quarantine (
  id TEXT PRIMARY KEY,
  source_table TEXT NOT NULL,
  source_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  utr_hash TEXT NOT NULL,
  reason TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  quarantined_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owner_utr_reviews (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  order_id TEXT,
  utr_hash TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'duplicate_utr',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','dismissed')),
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_utr_reviews_merchant
  ON owner_utr_reviews(merchant_id, status, created_at DESC);
