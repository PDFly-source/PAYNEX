-- Master backend (Stage 1.6): order archive/grace/confirmation-label
-- columns + paise-offset-capable owner_orders, dispute notes, screenshot
-- proof metadata+blob, unmatched credits, LocalProof evidence, expenses,
-- refund/adjustment records, API request logs, diagnostics, bank-match
-- records and owner sweep reminders.
--
-- owner_orders rebuild: migration 0040 pinned offset_paise=0 and
-- payable=base with CHECKs, so optional server-calculated paise offset
-- (OFF by default in owner_settings) needs a table rebuild. Data is
-- copied verbatim; existing rows keep offset 0. This file is NOT
-- re-runnable (the rebuild would fail/duplicate); deploy workflows probe
-- pragma_table_info('owner_orders') for 'archived_at' and skip when
-- already applied. Requires 0044 (gateway columns) first.
-- Honesty: bank_verified stays CHECK(=0). Auto-confirmation (owner
-- correction, trusted LocalProof notification only) still records
-- bank_verified=0 with confirmation_label
-- 'Auto-confirmed Notification matched'.

PRAGMA foreign_keys=OFF;
DROP TABLE IF EXISTS owner_orders_new_0046;
CREATE TABLE owner_orders_new_0046 (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  upi_id TEXT NOT NULL DEFAULT '',
  payee_name TEXT NOT NULL DEFAULT '',
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  offset_paise INTEGER NOT NULL DEFAULT 0 CHECK(offset_paise BETWEEN 0 AND 9),
  payable_amount_minor INTEGER NOT NULL CHECK(payable_amount_minor > 0 AND payable_amount_minor = base_amount_minor + offset_paise),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  note TEXT,
  customer_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','observed_paid','confirmed','rejected','expired','cancelled')),
  utr_hash TEXT,
  utr_masked TEXT,
  observation_id TEXT,
  observed_at TEXT,
  confirmed_at TEXT,
  confirmed_by TEXT,
  rejected_at TEXT,
  rejection_reason TEXT,
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  app_id TEXT,
  mode TEXT NOT NULL DEFAULT 'live' CHECK(mode IN ('test','live')),
  receipt TEXT,
  metadata_json TEXT,
  return_url TEXT,
  cancel_url TEXT,
  checkout_token_hash TEXT,
  archived_at TEXT,
  grace_extensions INTEGER NOT NULL DEFAULT 0 CHECK(grace_extensions BETWEEN 0 AND 20),
  confirmation_source TEXT,
  confirmation_label TEXT,
  collection_source TEXT NOT NULL DEFAULT 'direct',
  payment_link_id TEXT
);
INSERT INTO owner_orders_new_0046 (
  id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,
  payable_amount_minor,currency,note,customer_ref,status,utr_hash,utr_masked,
  observation_id,observed_at,confirmed_at,confirmed_by,rejected_at,
  rejection_reason,bank_verified,expires_at,created_at,updated_at,
  app_id,mode,receipt,metadata_json,return_url,cancel_url,checkout_token_hash
)
SELECT
  id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,
  payable_amount_minor,currency,note,customer_ref,status,utr_hash,utr_masked,
  observation_id,observed_at,confirmed_at,confirmed_by,rejected_at,
  rejection_reason,bank_verified,expires_at,created_at,updated_at,
  app_id,mode,receipt,metadata_json,return_url,cancel_url,checkout_token_hash
FROM owner_orders;
DROP TABLE owner_orders;
ALTER TABLE owner_orders_new_0046 RENAME TO owner_orders;
CREATE INDEX IF NOT EXISTS idx_owner_orders_merchant_status
  ON owner_orders(merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_orders_expiry
  ON owner_orders(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_orders_merchant_utr_confirmed
  ON owner_orders(merchant_id, utr_hash)
  WHERE utr_hash IS NOT NULL AND status = 'confirmed';
CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_orders_app_receipt
  ON owner_orders(app_id, receipt)
  WHERE receipt IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_owner_orders_checkout_token_hash
  ON owner_orders(checkout_token_hash);
CREATE INDEX IF NOT EXISTS idx_owner_orders_app_mode_status
  ON owner_orders(app_id, mode, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_orders_archived
  ON owner_orders(merchant_id, archived_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_orders_payable_open
  ON owner_orders(merchant_id, payable_amount_minor, status);
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS owner_dispute_notes (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  order_id TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_owner_dispute_notes_order
  ON owner_dispute_notes(merchant_id, order_id, created_at DESC);

-- Screenshot proof: metadata + capped base64 blob in D1 (no R2 binding in
-- this deployment). API enforces type/magic/size caps; a screenshot is
-- evidence for owner review only and never confirms a payment.
CREATE TABLE IF NOT EXISTS owner_screenshot_proofs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  order_id TEXT,
  filename TEXT,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
  sha256_hex TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  note TEXT,
  claimed_amount_minor INTEGER,
  utr_masked TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_screenshot_proofs_order
  ON owner_screenshot_proofs(merchant_id, order_id, created_at DESC);

-- Credits that could not be uniquely matched to an order. Owner links
-- them manually, or a later matching order auto-links (trusted
-- notification + exact amount + unique UTR may then auto-confirm).
CREATE TABLE IF NOT EXISTS owner_unmatched_credits (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  source TEXT NOT NULL DEFAULT 'localproof_notification',
  source_package TEXT,
  app_label TEXT,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  direction TEXT NOT NULL DEFAULT 'credit' CHECK(direction IN ('credit','debit','unknown')),
  utr_hash TEXT,
  utr_masked TEXT,
  observed_at TEXT,
  evidence_id TEXT,
  candidate_order_ids_json TEXT NOT NULL DEFAULT '[]',
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','linked','dismissed')),
  linked_order_id TEXT,
  duplicate_utr INTEGER NOT NULL DEFAULT 0 CHECK(duplicate_utr IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_unmatched_credits_open
  ON owner_unmatched_credits(merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_unmatched_credits_amount
  ON owner_unmatched_credits(merchant_id, amount_minor, status);

-- Minimised evidence ingest (notification/SMS/screenshot/manual/bank CSV).
-- Raw notification/SMS text is never stored: amount/UTR/package only.
CREATE TABLE IF NOT EXISTS owner_evidence (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  source TEXT NOT NULL,
  source_package TEXT,
  app_label TEXT,
  device_id TEXT,
  amount_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  direction TEXT NOT NULL DEFAULT 'credit' CHECK(direction IN ('credit','debit','unknown')),
  utr_hash TEXT,
  utr_masked TEXT,
  observed_at TEXT,
  order_id TEXT,
  unmatched_credit_id TEXT,
  outcome TEXT NOT NULL DEFAULT 'recorded',
  duplicate_utr INTEGER NOT NULL DEFAULT 0 CHECK(duplicate_utr IN (0,1)),
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_evidence_merchant
  ON owner_evidence(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_evidence_utr
  ON owner_evidence(merchant_id, utr_hash);

CREATE TABLE IF NOT EXISTS owner_expenses (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  spent_at TEXT NOT NULL DEFAULT (datetime('now')),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_expenses_merchant
  ON owner_expenses(merchant_id, spent_at DESC);

-- Refund/adjustment RECORDS only. PAYNEX never moves money; the owner
-- pays refunds from their own UPI app and records them here.
CREATE TABLE IF NOT EXISTS owner_refunds_adjustments (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  order_id TEXT,
  kind TEXT NOT NULL DEFAULT 'refund' CHECK(kind IN ('refund','adjustment')),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency = 'INR'),
  reason TEXT,
  method TEXT,
  status TEXT NOT NULL DEFAULT 'recorded' CHECK(status IN ('recorded','void')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_refunds_merchant
  ON owner_refunds_adjustments(merchant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owner_api_request_logs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_api_logs_merchant
  ON owner_api_request_logs(merchant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS owner_diagnostics (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  level TEXT NOT NULL DEFAULT 'info' CHECK(level IN ('debug','info','warn','error')),
  event TEXT NOT NULL,
  message TEXT,
  context_json TEXT NOT NULL DEFAULT '{}',
  app_version TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_diagnostics_merchant
  ON owner_diagnostics(merchant_id, created_at DESC);

-- Bank-match ticks: notification credit auto-ticks; statement CSV import
-- auto-matches by UTR/amount/date. A tick is reconciliation bookkeeping,
-- bank_verified stays 0.
CREATE TABLE IF NOT EXISTS owner_bank_matches (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  order_id TEXT,
  source TEXT NOT NULL DEFAULT 'notification',
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  utr_hash TEXT,
  utr_masked TEXT,
  value_date TEXT,
  narration TEXT,
  status TEXT NOT NULL DEFAULT 'unmatched' CHECK(status IN ('unmatched','matched','review','dismissed')),
  matched_at TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_bank_matches_merchant
  ON owner_bank_matches(merchant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_bank_matches_order
  ON owner_bank_matches(merchant_id, order_id);

CREATE TABLE IF NOT EXISTS owner_sweep_reminders (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  summary_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  acknowledged_at TEXT,
  acknowledged_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_owner_sweep_reminders_open
  ON owner_sweep_reminders(merchant_id, acknowledged_at, created_at DESC);
