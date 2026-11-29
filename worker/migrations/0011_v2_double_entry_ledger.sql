-- PAYNEX V2: merchant-owned collection ledger mirror.
-- These are accounting records only; PAYNEX does not custody or move funds.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS ledger_accounts (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','income','expense')),
  currency TEXT NOT NULL DEFAULT 'INR',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (merchant_id, account_code, currency)
);
CREATE TABLE IF NOT EXISTS ledger_journals (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
  source TEXT NOT NULL,
  evidence_type TEXT NOT NULL,
  evidence_reference_hash TEXT NOT NULL,
  currency TEXT NOT NULL,
  total_minor INTEGER NOT NULL CHECK(total_minor > 0),
  status TEXT NOT NULL DEFAULT 'posted' CHECK(status = 'posted'),
  posted_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(id, merchant_id)
);
CREATE INDEX IF NOT EXISTS idx_ledger_journals_merchant_posted ON ledger_journals(merchant_id, posted_at DESC);
CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  journal_id TEXT NOT NULL,
  merchant_id TEXT NOT NULL,
  account_code TEXT NOT NULL,
  currency TEXT NOT NULL,
  side TEXT NOT NULL CHECK(side IN ('debit','credit')),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (journal_id, merchant_id) REFERENCES ledger_journals(id, merchant_id),
  FOREIGN KEY (merchant_id, account_code, currency) REFERENCES ledger_accounts(merchant_id, account_code, currency),
  UNIQUE(journal_id, account_code)
);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_merchant ON ledger_entries(merchant_id, journal_id);
CREATE TRIGGER IF NOT EXISTS ledger_journals_no_update BEFORE UPDATE ON ledger_journals BEGIN SELECT RAISE(ABORT, 'ledger journals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_journals_no_delete BEFORE DELETE ON ledger_journals BEGIN SELECT RAISE(ABORT, 'ledger journals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update BEFORE UPDATE ON ledger_entries BEGIN SELECT RAISE(ABORT, 'ledger entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete BEFORE DELETE ON ledger_entries BEGIN SELECT RAISE(ABORT, 'ledger entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_accounts_no_delete BEFORE DELETE ON ledger_accounts BEGIN SELECT RAISE(ABORT, 'ledger accounts cannot be deleted'); END;
