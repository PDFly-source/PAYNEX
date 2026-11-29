-- Phase 2: separate merchant invoicing and immutable double-entry billing journal.
CREATE TABLE IF NOT EXISTS billing_invoices (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  subtotal_minor INTEGER NOT NULL CHECK(subtotal_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','void')),
  due_at TEXT NOT NULL,
  paid_at TEXT,
  paid_reference TEXT,
  paid_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id,period_start,period_end,currency),
  CHECK(period_start <= period_end)
);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_status_due ON billing_invoices(status,due_at);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_merchant ON billing_invoices(merchant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS billing_invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES billing_invoices(id),
  commission_ledger_id TEXT NOT NULL UNIQUE REFERENCES commission_ledger(id),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','credited')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_billing_invoice_items_invoice ON billing_invoice_items(invoice_id);

CREATE TABLE IF NOT EXISTS billing_journal_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  last_hash TEXT NOT NULL
);
INSERT OR IGNORE INTO billing_journal_state(id,last_hash) VALUES (1,'0000000000000000000000000000000000000000000000000000000000000000');

CREATE TABLE IF NOT EXISTS billing_journal_entries (
  id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  previous_hash TEXT NOT NULL UNIQUE,
  entry_hash TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS billing_journal_lines (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES billing_journal_entries(id),
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  account_code TEXT NOT NULL CHECK(account_code IN ('commission_receivable','fee_revenue','cash_clearing')),
  debit_minor INTEGER NOT NULL DEFAULT 0 CHECK(debit_minor >= 0),
  credit_minor INTEGER NOT NULL DEFAULT 0 CHECK(credit_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  CHECK((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))
);
CREATE INDEX IF NOT EXISTS idx_billing_journal_lines_merchant ON billing_journal_lines(merchant_id,entry_id);

-- Journal rows are append-only. The state pointer is the only mutable chain record.
CREATE TRIGGER IF NOT EXISTS billing_journal_entries_no_update
BEFORE UPDATE ON billing_journal_entries BEGIN SELECT RAISE(ABORT,'billing journal entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS billing_journal_entries_no_delete
BEFORE DELETE ON billing_journal_entries BEGIN SELECT RAISE(ABORT,'billing journal entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS billing_journal_lines_no_update
BEFORE UPDATE ON billing_journal_lines BEGIN SELECT RAISE(ABORT,'billing journal lines are immutable'); END;
CREATE TRIGGER IF NOT EXISTS billing_journal_lines_no_delete
BEFORE DELETE ON billing_journal_lines BEGIN SELECT RAISE(ABORT,'billing journal lines are immutable'); END;
