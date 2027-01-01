-- Stage 1.3/1.4: Dedicated owner_ledger_entries table (avoiding collision with 0020 double-entry ledger_entries)
-- and idempotent backfill of owner_payment_links UPI/payee snapshot from owner_profile.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS owner_ledger_entries (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  order_id TEXT NOT NULL UNIQUE,
  entry_type TEXT NOT NULL CHECK(entry_type IN ('owner_collection','reversal')),
  direction TEXT NOT NULL DEFAULT 'credit' CHECK(direction IN ('credit','debit')),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  utr_hash TEXT,
  attested_by TEXT NOT NULL,
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_owner_ledger_entries_merchant_created
  ON owner_ledger_entries(merchant_id, created_at DESC);

UPDATE owner_payment_links
   SET upi_id = COALESCE(NULLIF(upi_id, ''), (SELECT upi_id FROM owner_profile WHERE id = 'owner'), ''),
       payee_name = COALESCE(NULLIF(payee_name, ''), (SELECT payee_name FROM owner_profile WHERE id = 'owner'), '')
 WHERE upi_id IS NULL OR upi_id = '' OR payee_name IS NULL OR payee_name = '';
