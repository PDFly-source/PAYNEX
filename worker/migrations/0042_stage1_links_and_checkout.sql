-- Stage 1: Payment links and public checkout order mappings for owner personal UPI.
-- Additive only, idempotent.

CREATE TABLE IF NOT EXISTS owner_payment_links (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  upi_id TEXT NOT NULL DEFAULT '',
  payee_name TEXT NOT NULL DEFAULT '',
  label TEXT,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK(max_uses BETWEEN 1 AND 1000),
  uses INTEGER NOT NULL DEFAULT 0 CHECK(uses >= 0),
  expires_at TEXT,
  disabled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_payment_links_merchant
  ON owner_payment_links(merchant_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_payment_links_token
  ON owner_payment_links(token);

CREATE TABLE IF NOT EXISTS owner_public_orders (
  public_token TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES owner_orders(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL,
  payment_link_id TEXT REFERENCES owner_payment_links(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_public_orders_merchant
  ON owner_public_orders(merchant_id, created_at DESC);
