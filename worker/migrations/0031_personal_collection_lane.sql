-- Personal collection lane (Route B: owner-operated personal UPI ID).
--
-- This lane is deliberately separate from merchant checkout. It never loosens the
-- merchant gates: personal UPI stays rejected on public merchant checkout, and this
-- lane can only be operated by the authenticated owner of the merchant record.
--
-- Money is received directly into the owner's own UPI account. PAYNEX never holds,
-- pools or settles funds. A signed Android observation produces 'observed_paid' only;
-- 'confirmed' requires the owner's explicit attestation.

CREATE TABLE IF NOT EXISTS personal_collection_profiles (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  upi_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'personal' CHECK(account_type='personal'),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  daily_cap_minor INTEGER NOT NULL DEFAULT 200000 CHECK(daily_cap_minor > 0),
  monthly_cap_minor INTEGER NOT NULL DEFAULT 2000000 CHECK(monthly_cap_minor > 0),
  max_order_minor INTEGER NOT NULL DEFAULT 200000 CHECK(max_order_minor > 0),
  max_open_orders INTEGER NOT NULL DEFAULT 5 CHECK(max_open_orders BETWEEN 1 AND 50),
  allowlist_only INTEGER NOT NULL DEFAULT 1 CHECK(allowlist_only IN (0,1)),
  sweep_interval_hours INTEGER NOT NULL DEFAULT 24 CHECK(sweep_interval_hours BETWEEN 1 AND 168),
  last_sweep_at TEXT,
  risk_acknowledged_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS personal_collection_allowlist (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(merchant_id, customer_ref)
);

CREATE TABLE IF NOT EXISTS personal_collection_orders (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  offset_paise INTEGER NOT NULL CHECK(offset_paise BETWEEN 1 AND 9),
  payable_amount_minor INTEGER NOT NULL CHECK(payable_amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  note TEXT,
  customer_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','observed_paid','confirmed','expired','cancelled')),
  expires_at TEXT NOT NULL,
  observation_id TEXT REFERENCES localproof_observations(id),
  observed_at TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One live order per exact payable amount per merchant: this is the collision guard.
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_orders_amount_active
  ON personal_collection_orders(merchant_id,payable_amount_minor)
  WHERE status IN ('pending','observed_paid');

-- One signed observation can back at most one order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_orders_observation
  ON personal_collection_orders(observation_id)
  WHERE observation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_personal_orders_merchant_status
  ON personal_collection_orders(merchant_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_orders_expiry
  ON personal_collection_orders(expires_at);

CREATE TABLE IF NOT EXISTS personal_collection_events (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  order_id TEXT,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_personal_events_merchant
  ON personal_collection_events(merchant_id,created_at DESC);
