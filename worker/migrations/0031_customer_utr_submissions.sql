PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS customer_utr_submissions (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  utr TEXT NOT NULL,
  utr_normalized TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','matched_statement','confirmed','rejected')),
  customer_note TEXT,
  owner_evidence_note TEXT,
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT,
  reviewed_by TEXT,
  UNIQUE(merchant_id, utr_normalized),
  UNIQUE(transaction_id)
);
CREATE INDEX IF NOT EXISTS idx_customer_utr_merchant_status ON customer_utr_submissions(merchant_id,status,submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_utr_transaction ON customer_utr_submissions(transaction_id);
