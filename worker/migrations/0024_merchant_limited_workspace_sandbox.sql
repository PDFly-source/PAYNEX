-- Draft storefront and explicitly simulated checkout records for limited merchants.
-- These records are isolated from live orders, transactions, fulfilments and ledgers.
CREATE TABLE IF NOT EXISTS merchant_limited_workspace (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 2 AND 100),
  description TEXT NOT NULL DEFAULT '',
  support_email TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS merchant_sandbox_checkouts (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  merchant_reference TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor BETWEEN 1 AND 100000000),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('upi_qr','upi_intent','card','netbanking','wallet')),
  simulated_outcome TEXT NOT NULL CHECK(simulated_outcome IN ('pending','success_simulated','failed_simulated')),
  environment TEXT NOT NULL DEFAULT 'sandbox' CHECK(environment='sandbox'),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id,merchant_reference)
);
CREATE INDEX IF NOT EXISTS idx_merchant_sandbox_checkouts
  ON merchant_sandbox_checkouts(merchant_id,created_at DESC);
