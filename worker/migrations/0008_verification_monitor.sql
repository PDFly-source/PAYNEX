CREATE TABLE IF NOT EXISTS verification_attempts (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  attempt_type TEXT NOT NULL CHECK(attempt_type IN ('webhook','status_api','reconciliation')),
  outcome TEXT NOT NULL CHECK(outcome IN ('verified','pending','mismatch','rejected','error')),
  provider_reference TEXT,
  evidence_hash TEXT,
  reason_code TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_verification_attempts_tx ON verification_attempts(transaction_id,created_at DESC);

CREATE TABLE IF NOT EXISTS reconciliation_cases (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'unassigned',
  reason_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','investigating','resolved','ignored')),
  last_checked_at TEXT,
  resolution_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reconciliation_cases_status ON reconciliation_cases(status,updated_at);

CREATE TABLE IF NOT EXISTS provider_health (
  provider TEXT PRIMARY KEY,
  mode TEXT NOT NULL DEFAULT 'disabled' CHECK(mode IN ('disabled','sandbox','production')),
  last_webhook_at TEXT,
  last_success_at TEXT,
  last_error_at TEXT,
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transaction_risk_flags (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  flag_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('low','medium','high','critical')),
  details_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewed','dismissed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(transaction_id,flag_code)
);
CREATE INDEX IF NOT EXISTS idx_risk_flags_status ON transaction_risk_flags(status,severity,created_at DESC);

-- Explicit provider identity lets the watchdog route cases without guessing from a payment method label.
ALTER TABLE transactions ADD COLUMN provider_code TEXT;
CREATE INDEX IF NOT EXISTS idx_transactions_provider_status ON transactions(provider_code,status,created_at);

ALTER TABLE transactions ADD COLUMN provider_order_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_provider_order ON transactions(provider_code,provider_order_id) WHERE provider_code IS NOT NULL AND provider_order_id IS NOT NULL;

INSERT OR IGNORE INTO provider_health (provider,mode) VALUES ('paytm','disabled');
