-- Stage 1: Internal ledger entries for owner-confirmed personal UPI collections.
-- Internal ledger only - not a bank balance. bank_verified is constrained to 0.
-- Additive only, idempotent.

CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  order_id TEXT NOT NULL UNIQUE,
  entry_type TEXT NOT NULL CHECK(entry_type IN ('owner_collection','reversal')),
  direction TEXT NOT NULL DEFAULT 'credit' CHECK(direction IN ('credit','debit')),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  utr_hash TEXT,
  attested_by TEXT NOT NULL,
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_merchant_created
  ON ledger_entries(merchant_id, created_at DESC);
