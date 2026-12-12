-- Premium workspace modules: customers, catalogue extras, discounts, support inbox,
-- dispute evidence, branding, integrations registry, UPI mandates (provider-gated)
-- and a points-only loyalty ledger.
--
-- Safety notes:
--   * Nothing here can confirm a payment, move money, or change bank_verified.
--   * Loyalty points are a merchant bookkeeping record, never a balance held by PAYNEX.
--   * upi_mandates rows may only be created through a configured provider adapter;
--     the API refuses creation while no adapter is configured.
--   * Additive and idempotent: CREATE TABLE IF NOT EXISTS only, no ALTER, no data rewrite.

CREATE TABLE IF NOT EXISTS merchant_customers (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  display_name TEXT,
  email TEXT,
  phone TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','blocked','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id, customer_ref)
);
CREATE INDEX IF NOT EXISTS idx_customers_merchant ON merchant_customers(merchant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS merchant_discounts (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('percent','fixed')),
  value INTEGER NOT NULL CHECK(value > 0),
  min_amount_minor INTEGER NOT NULL DEFAULT 0 CHECK(min_amount_minor >= 0),
  max_redemptions INTEGER NOT NULL DEFAULT 0 CHECK(max_redemptions >= 0),
  redemptions INTEGER NOT NULL DEFAULT 0 CHECK(redemptions >= 0),
  expires_at TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id, code),
  CHECK((kind = 'percent' AND value BETWEEN 1 AND 100) OR kind = 'fixed')
);
CREATE INDEX IF NOT EXISTS idx_discounts_merchant ON merchant_discounts(merchant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  requester_ref TEXT,
  channel TEXT NOT NULL DEFAULT 'workspace' CHECK(channel IN ('workspace','email','whatsapp','phone','merchant_portal')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','pending','resolved','closed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_merchant ON support_tickets(merchant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  author_role TEXT NOT NULL CHECK(author_role IN ('owner','merchant','system')),
  author_ref TEXT,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_messages_ticket ON support_messages(ticket_id, created_at);

CREATE TABLE IF NOT EXISTS merchant_branding (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  display_name TEXT,
  headline TEXT,
  accent_color TEXT NOT NULL DEFAULT '#b9f477' CHECK(length(accent_color) = 7),
  receipt_note TEXT,
  support_email TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS merchant_integrations (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('webhook','erp','accounting','crm','analytics','messaging','custom')),
  label TEXT NOT NULL,
  endpoint_hint TEXT,
  config_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'inactive' CHECK(status IN ('active','inactive','revoked')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_integrations_merchant ON merchant_integrations(merchant_id, status, created_at DESC);

-- Provider-gated. No row may be created without a configured mandate adapter.
CREATE TABLE IF NOT EXISTS upi_mandates (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  umn TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  frequency TEXT NOT NULL CHECK(frequency IN ('daily','weekly','monthly','quarterly','yearly','as_presented')),
  provider_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_activation' CHECK(status IN ('pending_activation','active','paused','revoked','failed')),
  next_debit_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider_code, umn)
);

-- Points only. Never a stored-value or wallet balance.
CREATE TABLE IF NOT EXISTS loyalty_accounts (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  points_balance INTEGER NOT NULL DEFAULT 0,
  lifetime_earned INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(merchant_id, customer_ref)
);

CREATE TABLE IF NOT EXISTS loyalty_points_ledger (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  delta_points INTEGER NOT NULL CHECK(delta_points <> 0),
  reason TEXT NOT NULL,
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_loyalty_ledger_merchant ON loyalty_points_ledger(merchant_id, created_at DESC);
