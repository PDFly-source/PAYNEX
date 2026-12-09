-- Public checkout path for the personal collection lane.
--
-- The owner mints a link that fixes the amount and the customer reference on the
-- server, so an unauthenticated customer can create an order without ever seeing the
-- merchant API key. Links are capped, expirable and revocable.
--
-- Deliberately additive and idempotent: no ALTER TABLE, so it can be re-applied.
-- Nothing here marks a payment paid. A public order still needs a signed device
-- observation (observed_paid) and the owner's attestation (confirmed).

CREATE TABLE IF NOT EXISTS personal_collection_checkout_links (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  label TEXT,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  customer_ref TEXT NOT NULL,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK(max_uses BETWEEN 1 AND 1000),
  uses INTEGER NOT NULL DEFAULT 0 CHECK(uses >= 0),
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_personal_checkout_links_merchant
  ON personal_collection_checkout_links(merchant_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_checkout_links_token
  ON personal_collection_checkout_links(token);

-- Maps an unguessable public token to one order. Kept in its own table so the
-- existing order table needs no schema change and the public token can never be
-- confused with an internal order id.
CREATE TABLE IF NOT EXISTS personal_collection_public_orders (
  public_token TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES personal_collection_orders(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  checkout_link_id TEXT REFERENCES personal_collection_checkout_links(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_personal_public_orders_merchant
  ON personal_collection_public_orders(merchant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_public_orders_link
  ON personal_collection_public_orders(checkout_link_id);
