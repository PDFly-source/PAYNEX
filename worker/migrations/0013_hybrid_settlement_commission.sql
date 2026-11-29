-- Hybrid settlement and provider-approved commission readiness.
-- Defaults are fail-closed: direct merchant settlement, 0% platform fee,
-- and no provider split collection until explicit provider approval is recorded.
CREATE TABLE IF NOT EXISTS platform_commercial_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settlement_model TEXT NOT NULL DEFAULT 'direct_merchant' CHECK (settlement_model IN ('direct_merchant','platform_managed')),
  commission_basis_points INTEGER NOT NULL DEFAULT 0 CHECK (commission_basis_points IN (0,100,200)),
  commission_collection_mode TEXT NOT NULL DEFAULT 'disabled' CHECK (commission_collection_mode IN ('disabled','provider_split','separate_invoice')),
  provider_split_approved INTEGER NOT NULL DEFAULT 0 CHECK (provider_split_approved IN (0,1)),
  provider_name TEXT,
  provider_approval_reference TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (commission_collection_mode <> 'provider_split' OR (provider_split_approved = 1 AND provider_name IS NOT NULL AND length(trim(provider_name)) > 0 AND provider_approval_reference IS NOT NULL AND length(trim(provider_approval_reference)) > 0))
);
INSERT OR IGNORE INTO platform_commercial_settings (id) VALUES (1);

CREATE TABLE IF NOT EXISTS commission_ledger (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
  gross_amount_minor INTEGER NOT NULL CHECK (gross_amount_minor > 0),
  commission_basis_points INTEGER NOT NULL CHECK (commission_basis_points IN (100,200)),
  commission_amount_minor INTEGER NOT NULL CHECK (commission_amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  collection_mode TEXT NOT NULL CHECK (collection_mode IN ('provider_split','separate_invoice')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','collected','invoiced','waived','failed')),
  provider_fee_reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_commission_ledger_merchant_status ON commission_ledger(merchant_id,status,created_at DESC);
