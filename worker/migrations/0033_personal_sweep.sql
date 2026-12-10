-- Scheduled sweep for the personal collection lane.
--
-- A sweep expires stale pending orders, re-runs observation matching and records
-- what it found. It never moves money, never confirms a payment and never sets
-- bank_verified. Reminders are bookkeeping rows the owner acknowledges in the
-- dashboard; they are not transfers.
--
-- Deliberately additive and idempotent: CREATE ... IF NOT EXISTS only.

CREATE TABLE IF NOT EXISTS personal_sweep_runs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  trigger TEXT NOT NULL DEFAULT 'schedule' CHECK(trigger IN ('schedule','manual')),
  status TEXT NOT NULL DEFAULT 'running' CHECK(status IN ('running','completed','failed')),
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT,
  expired_orders INTEGER NOT NULL DEFAULT 0,
  matched INTEGER NOT NULL DEFAULT 0,
  ambiguous INTEGER NOT NULL DEFAULT 0,
  pending_orders INTEGER NOT NULL DEFAULT 0,
  unmatched_credits INTEGER NOT NULL DEFAULT 0,
  reminders_created INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_personal_sweep_runs_merchant
  ON personal_sweep_runs(merchant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS personal_sweep_reminders (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  sweep_run_id TEXT REFERENCES personal_sweep_runs(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK(kind IN ('pending_orders','unmatched_credits')),
  dedupe_key TEXT NOT NULL UNIQUE,
  summary_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  acknowledged_at TEXT,
  acknowledged_note TEXT
);

CREATE INDEX IF NOT EXISTS idx_personal_sweep_reminders_open
  ON personal_sweep_reminders(merchant_id, acknowledged_at, created_at DESC);
