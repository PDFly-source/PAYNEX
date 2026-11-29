PRAGMA foreign_keys = ON;
-- PAYNEX 10-system foundation. Additive only; existing records are preserved.
-- Provider credentials MUST be encrypted by the Worker before insertion.
CREATE TABLE IF NOT EXISTS merchant_payment_provider_connections (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 provider_code TEXT NOT NULL, rail_type TEXT NOT NULL CHECK(rail_type IN ('upi_api','gateway')),
 environment TEXT NOT NULL DEFAULT 'test' CHECK(environment IN ('test','live')),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending_review','active','disabled','rejected')),
 credential_ciphertext TEXT, credential_key_version TEXT, public_config_json TEXT NOT NULL DEFAULT '{}',
 verified_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(merchant_id,provider_code,environment)
);
CREATE INDEX IF NOT EXISTS idx_provider_connections_merchant ON merchant_payment_provider_connections(merchant_id,status);

CREATE TABLE IF NOT EXISTS payment_routing_rules (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 priority INTEGER NOT NULL DEFAULT 100, enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
 min_amount_minor INTEGER, max_amount_minor INTEGER, currency TEXT NOT NULL DEFAULT 'INR',
 allowed_rails_json TEXT NOT NULL, preferred_provider TEXT,
 fee_mode TEXT NOT NULL DEFAULT 'merchant_absorbs' CHECK(fee_mode IN ('merchant_absorbs','customer_pays','disabled')),
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 CHECK(min_amount_minor IS NULL OR min_amount_minor >= 0),
 CHECK(max_amount_minor IS NULL OR max_amount_minor >= 0),
 CHECK(min_amount_minor IS NULL OR max_amount_minor IS NULL OR min_amount_minor <= max_amount_minor)
);
CREATE INDEX IF NOT EXISTS idx_routing_rules_merchant ON payment_routing_rules(merchant_id,enabled,priority);

CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 offer_id TEXT REFERENCES offer_catalog(id), order_number TEXT NOT NULL, customer_ref TEXT,
 customer_name TEXT, customer_email TEXT, amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
 currency TEXT NOT NULL DEFAULT 'INR',
 status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created','awaiting_payment','paid','partially_refunded','refunded','cancelled','expired','review')),
 description TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', paid_at TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(merchant_id,order_number)
);
CREATE INDEX IF NOT EXISTS idx_orders_merchant_created ON orders(merchant_id,created_at DESC);

CREATE TABLE IF NOT EXISTS payment_attempts (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE, transaction_id TEXT REFERENCES transactions(id),
 rail_type TEXT NOT NULL CHECK(rail_type IN ('upi_api','gateway','direct_upi')), provider_code TEXT,
 provider_reference TEXT, status TEXT NOT NULL DEFAULT 'created' CHECK(status IN ('created','pending','unknown','verified','failed','expired','cancelled')),
 amount_minor INTEGER NOT NULL CHECK(amount_minor > 0), currency TEXT NOT NULL DEFAULT 'INR',
 idempotency_key TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(merchant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_payment_attempts_order ON payment_attempts(merchant_id,order_id,created_at DESC);

CREATE TABLE IF NOT EXISTS reconciliation_batches (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 source_type TEXT NOT NULL CHECK(source_type IN ('provider_report','bank_statement','manual')),
 file_name TEXT, status TEXT NOT NULL DEFAULT 'uploaded' CHECK(status IN ('uploaded','processing','completed','needs_review','failed')),
 total_rows INTEGER NOT NULL DEFAULT 0, matched_rows INTEGER NOT NULL DEFAULT 0, unmatched_rows INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT
);
CREATE TABLE IF NOT EXISTS reconciliation_items (
 id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES reconciliation_batches(id) ON DELETE CASCADE,
 merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, transaction_id TEXT REFERENCES transactions(id),
 external_reference TEXT, amount_minor INTEGER, currency TEXT NOT NULL DEFAULT 'INR',
 item_status TEXT NOT NULL DEFAULT 'unmatched' CHECK(item_status IN ('matched','unmatched','amount_mismatch','duplicate','manual_review')),
 row_data_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_reconciliation_items_batch ON reconciliation_items(batch_id,item_status);

CREATE TABLE IF NOT EXISTS saas_billing_profiles (
 merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
 billing_mode TEXT NOT NULL DEFAULT 'transaction_fee' CHECK(billing_mode IN ('transaction_fee','subscription','free')),
 fee_basis_points INTEGER NOT NULL DEFAULT 100 CHECK(fee_basis_points BETWEEN 0 AND 200),
 grace_days INTEGER NOT NULL DEFAULT 7 CHECK(grace_days BETWEEN 0 AND 60),
 own_business_exempt INTEGER NOT NULL DEFAULT 0 CHECK(own_business_exempt IN (0,1)),
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS saas_invoices (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 invoice_number TEXT NOT NULL UNIQUE, period_start TEXT NOT NULL, period_end TEXT NOT NULL,
 currency TEXT NOT NULL DEFAULT 'INR', subtotal_minor INTEGER NOT NULL DEFAULT 0 CHECK(subtotal_minor >= 0),
 tax_minor INTEGER NOT NULL DEFAULT 0 CHECK(tax_minor >= 0), total_minor INTEGER NOT NULL DEFAULT 0 CHECK(total_minor >= 0),
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','issued','partially_paid','paid','overdue','void')),
 due_at TEXT, issued_at TEXT, paid_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(merchant_id,period_start,period_end)
);
CREATE TABLE IF NOT EXISTS saas_invoice_lines (
 id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL REFERENCES saas_invoices(id) ON DELETE CASCADE,
 source_transaction_id TEXT REFERENCES transactions(id), description TEXT NOT NULL,
 quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0), unit_amount_minor INTEGER NOT NULL CHECK(unit_amount_minor >= 0),
 line_total_minor INTEGER NOT NULL CHECK(line_total_minor >= 0), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_saas_invoices_merchant ON saas_invoices(merchant_id,status,due_at);

CREATE TABLE IF NOT EXISTS payment_disputes (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 transaction_id TEXT NOT NULL REFERENCES transactions(id), provider_code TEXT, provider_dispute_reference TEXT,
 reason_code TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','evidence_required','submitted','won','lost','closed')),
 response_due_at TEXT, evidence_json TEXT NOT NULL DEFAULT '{}',
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(provider_code,provider_dispute_reference)
);
CREATE INDEX IF NOT EXISTS idx_disputes_merchant_status ON payment_disputes(merchant_id,status,created_at DESC);

CREATE TABLE IF NOT EXISTS merchant_review_records (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 review_type TEXT NOT NULL CHECK(review_type IN ('identity','business','bank_ownership','risk')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','expired')),
 reviewer_id TEXT, evidence_ref TEXT, notes TEXT, reviewed_at TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_merchant_reviews ON merchant_review_records(merchant_id,review_type,status);
