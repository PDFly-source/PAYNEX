PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS merchants (
  id TEXT PRIMARY KEY,
  business_name TEXT NOT NULL,
  email TEXT,
  upi_id TEXT,
  upi_account_type TEXT NOT NULL DEFAULT 'personal' CHECK(upi_account_type IN ('personal','business')),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','suspended')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT 'Default',
  last_used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payment_links (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','expired')),
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  payment_link_id TEXT REFERENCES payment_links(id),
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  base_amount_minor INTEGER,
  unique_paise_offset_minor INTEGER NOT NULL DEFAULT 0 CHECK(unique_paise_offset_minor BETWEEN 0 AND 9),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','failed','expired','refunded')),
  method TEXT NOT NULL DEFAULT 'upi_intent',
  payer_reference TEXT,
  provider_reference TEXT,
  verification_source TEXT NOT NULL DEFAULT 'unverified',
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  secret_encrypted TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','delivered','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_response_code INTEGER,
  next_attempt_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS gateway_applications (
  id TEXT PRIMARY KEY,
  applicant_email TEXT NOT NULL,
  applicant_name TEXT,
  business_name TEXT NOT NULL,
  business_type TEXT NOT NULL,
  website TEXT,
  country TEXT NOT NULL DEFAULT 'India',
  monthly_volume TEXT NOT NULL DEFAULT 'Below ₹1 lakh',
  use_case TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK(status IN ('submitted','under_review','more_info_required','approved','rejected')),
  gateway_status TEXT NOT NULL DEFAULT 'not_configured' CHECK(gateway_status IN ('not_configured','provider_pending','connected')),
  review_note TEXT,
  reviewed_by TEXT,
  merchant_id TEXT REFERENCES merchants(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_gateway_applications_email ON gateway_applications(lower(applicant_email),created_at DESC);
CREATE INDEX IF NOT EXISTS idx_gateway_applications_status ON gateway_applications(status,created_at DESC);

CREATE TABLE IF NOT EXISTS legacy_application_imports (
  legacy_source_id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL UNIQUE REFERENCES gateway_applications(id) ON DELETE CASCADE,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT REFERENCES merchants(id),
  actor TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL,
  resource_type TEXT,
  resource_id TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id),
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_transactions_merchant_created ON transactions(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
CREATE INDEX IF NOT EXISTS idx_payment_links_merchant ON payment_links(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status ON webhook_deliveries(status, next_attempt_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK(request_count >= 0)
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON rate_limits(window_started_at);

CREATE TABLE IF NOT EXISTS provider_events (
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES transactions(id),
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (provider, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_provider_events_transaction ON provider_events(transaction_id);

CREATE TABLE IF NOT EXISTS offer_catalog (
 id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('subscription','product','digital_product','booking','wallet_topup','membership','donation','invoice','custom')),
 title TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor > 0), currency TEXT NOT NULL DEFAULT 'INR', duration_days INTEGER,
 metadata_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')), created_at TEXT NOT NULL DEFAULT (datetime('now')),
 CHECK((kind IN ('subscription','membership') AND duration_days BETWEEN 1 AND 3660) OR (kind NOT IN ('subscription','membership') AND duration_days IS NULL))
);
CREATE TABLE IF NOT EXISTS offer_payment_links (payment_link_id TEXT PRIMARY KEY REFERENCES payment_links(id) ON DELETE CASCADE, offer_id TEXT NOT NULL REFERENCES offer_catalog(id) ON DELETE CASCADE, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS payment_fulfillments (transaction_id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, offer_id TEXT NOT NULL REFERENCES offer_catalog(id), customer_ref TEXT, customer_email TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','fulfilled','review')), fulfilled_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, offer_id TEXT NOT NULL REFERENCES offer_catalog(id), transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id), customer_ref TEXT, customer_email TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','expired','cancelled')), starts_at TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS purchase_records (id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, offer_id TEXT NOT NULL REFERENCES offer_catalog(id), transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id), customer_ref TEXT, customer_email TEXT, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'fulfilled' CHECK(status IN ('fulfilled','review','refunded')), fulfilled_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE INDEX IF NOT EXISTS idx_offers_merchant_status ON offer_catalog(merchant_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON subscriptions(merchant_id,customer_ref,status);
CREATE INDEX IF NOT EXISTS idx_purchases_customer ON purchase_records(merchant_id,customer_ref,created_at DESC);

CREATE TABLE IF NOT EXISTS booking_reservations (
 id TEXT PRIMARY KEY,
 merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 offer_id TEXT NOT NULL REFERENCES offer_catalog(id),
 transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
 customer_ref TEXT,
 customer_email TEXT,
 booking_details_json TEXT NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'pending_schedule' CHECK(status IN ('pending_schedule','confirmed','cancelled')),
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_merchant_status ON booking_reservations(merchant_id,status,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_provider_reference ON transactions(method,provider_reference) WHERE provider_reference IS NOT NULL AND provider_reference<>'';

CREATE TABLE IF NOT EXISTS refund_requests (
 id TEXT PRIMARY KEY,
 merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
 transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id),
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 currency TEXT NOT NULL,
 reason TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','approved_waiting_provider','rejected','settled')),
 provider_refund_id TEXT UNIQUE,
 reviewed_by TEXT,
 review_reason TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 updated_at TEXT NOT NULL DEFAULT (datetime('now')),
 settled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_refunds_merchant_status ON refund_requests(merchant_id,status,created_at DESC);

-- Hybrid settlement and provider-approved commission readiness.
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


-- Phase 2 billing and double-entry journal schema.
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


-- Phase 2 unique invoice payment reference guard.
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_invoice_paid_reference ON billing_invoices(paid_reference) WHERE paid_reference IS NOT NULL;


-- Immutable, idempotent credit records for refunded invoice line items.
CREATE TABLE IF NOT EXISTS billing_invoice_item_credits (
  invoice_item_id TEXT PRIMARY KEY REFERENCES billing_invoice_items(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Phase 3 foundation: portable checkout sessions, secure BYOK onboarding and optional UPI unique-paise offsets.
-- Defaults are disabled. No provider credentials are activated by this migration.
CREATE TABLE IF NOT EXISTS merchant_checkout_preferences (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  unique_paise_enabled INTEGER NOT NULL DEFAULT 0 CHECK(unique_paise_enabled IN (0,1)),
  max_offset_paise INTEGER NOT NULL DEFAULT 3 CHECK(max_offset_paise BETWEEN 1 AND 9),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS merchant_unique_paise_slots (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  offset_paise INTEGER NOT NULL CHECK(offset_paise BETWEEN 1 AND 9),
  transaction_id TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(merchant_id,base_amount_minor,offset_paise)
);
CREATE INDEX IF NOT EXISTS idx_unique_paise_slots_expiry ON merchant_unique_paise_slots(expires_at);

CREATE TABLE IF NOT EXISTS checkout_sessions (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_merchant ON checkout_sessions(merchant_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_checkout_sessions_expiry ON checkout_sessions(expires_at);

CREATE TABLE IF NOT EXISTS merchant_provider_connections (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  provider_code TEXT NOT NULL CHECK(provider_code IN ('paytm','phonepe','razorpay','cashfree')),
  credentials_encrypted TEXT NOT NULL,
  public_config_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','disabled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id,provider_code)
);
CREATE INDEX IF NOT EXISTS idx_provider_connections_merchant ON merchant_provider_connections(merchant_id,status);



-- LocalProof device observation schema (kept aligned with migration 0028).
-- LocalProof stores only signed, minimised Android notification observations.
-- Device events are reconciliation hints and never authoritative payment confirmations.
CREATE TABLE IF NOT EXISTS localproof_devices (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Android device',
  public_key_jwk TEXT NOT NULL,
  key_thumbprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','revoked')),
  enrolled_at TEXT,
  last_seen_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS localproof_nonces (
  device_id TEXT NOT NULL REFERENCES localproof_devices(id) ON DELETE CASCADE,
  nonce_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(device_id,nonce_hash)
);
CREATE TABLE IF NOT EXISTS localproof_observations (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES localproof_devices(id) ON DELETE CASCADE,
  event_uuid TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source='android_notification_observation'),
  source_package TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  amount_minor INTEGER CHECK(amount_minor IS NULL OR amount_minor > 0),
  direction TEXT NOT NULL DEFAULT 'unknown' CHECK(direction IN ('credit','debit','unknown')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  observed_at TEXT NOT NULL,
  utr_hash TEXT,
  canonical_payload_hash TEXT NOT NULL,
  match_state TEXT NOT NULL DEFAULT 'unmatched' CHECK(match_state IN ('unmatched','possible_match','awaiting_bank_confirmation','ignored')),
  matched_transaction_id TEXT REFERENCES transactions(id),
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(device_id,event_uuid)
);
CREATE TABLE IF NOT EXISTS localproof_audit_events (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES localproof_devices(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK(action IN ('device_enrolled','device_revoked','observation_received','observation_rejected','observation_matched')),
  resource_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_localproof_devices_merchant_status ON localproof_devices(merchant_id,status);
CREATE INDEX IF NOT EXISTS idx_localproof_observations_merchant_received ON localproof_observations(merchant_id,received_at);
CREATE INDEX IF NOT EXISTS idx_localproof_nonces_expiry ON localproof_nonces(expires_at);

-- Existing installations add direction with migration 0029_localproof_observation_direction.sql.

-- Personal collection lane (Route B, migration 0031). Owner-operated collection into
-- the owner's own personal UPI ID. Isolated from merchant checkout: personal UPI stays
-- rejected on public merchant checkout, and PAYNEX never holds or settles funds here.
CREATE TABLE IF NOT EXISTS personal_collection_profiles (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  upi_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'personal' CHECK(account_type='personal'),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  daily_cap_minor INTEGER NOT NULL DEFAULT 200000 CHECK(daily_cap_minor > 0),
  monthly_cap_minor INTEGER NOT NULL DEFAULT 2000000 CHECK(monthly_cap_minor > 0),
  max_order_minor INTEGER NOT NULL DEFAULT 200000 CHECK(max_order_minor > 0),
  max_open_orders INTEGER NOT NULL DEFAULT 5 CHECK(max_open_orders BETWEEN 1 AND 50),
  allowlist_only INTEGER NOT NULL DEFAULT 1 CHECK(allowlist_only IN (0,1)),
  sweep_interval_hours INTEGER NOT NULL DEFAULT 24 CHECK(sweep_interval_hours BETWEEN 1 AND 168),
  last_sweep_at TEXT,
  risk_acknowledged_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS personal_collection_allowlist (
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  customer_ref TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(merchant_id, customer_ref)
);
CREATE TABLE IF NOT EXISTS personal_collection_orders (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  offset_paise INTEGER NOT NULL CHECK(offset_paise BETWEEN 1 AND 9),
  payable_amount_minor INTEGER NOT NULL CHECK(payable_amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  note TEXT,
  customer_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','observed_paid','confirmed','expired','cancelled')),
  expires_at TEXT NOT NULL,
  observation_id TEXT REFERENCES localproof_observations(id),
  observed_at TEXT,
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_orders_amount_active
  ON personal_collection_orders(merchant_id,payable_amount_minor)
  WHERE status IN ('pending','observed_paid');
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_orders_observation
  ON personal_collection_orders(observation_id)
  WHERE observation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_personal_orders_merchant_status
  ON personal_collection_orders(merchant_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_orders_expiry
  ON personal_collection_orders(expires_at);
CREATE TABLE IF NOT EXISTS personal_collection_events (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  order_id TEXT,
  kind TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_personal_events_merchant
  ON personal_collection_events(merchant_id,created_at DESC);

-- Public checkout path for the personal collection lane (migration 0032).
CREATE TABLE IF NOT EXISTS personal_collection_checkout_links (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  label TEXT,
  base_amount_minor INTEGER NOT NULL CHECK(base_amount_minor > 0),
  customer_ref TEXT NOT NULL,
  note TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK(max_uses BETWEEN 1 AND 1000),
  uses INTEGER NOT NULL DEFAULT 0 CHECK(uses >= 0),
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_personal_checkout_links_merchant
  ON personal_collection_checkout_links(merchant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_checkout_links_token
  ON personal_collection_checkout_links(token);
CREATE TABLE IF NOT EXISTS personal_collection_public_orders (
  public_token TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES personal_collection_orders(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  checkout_link_id TEXT REFERENCES personal_collection_checkout_links(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_personal_public_orders_merchant
  ON personal_collection_public_orders(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_personal_public_orders_link
  ON personal_collection_public_orders(checkout_link_id);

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

-- Native Owner app sessions. Store only SHA-256 token hashes; never persist replayable credentials.
CREATE TABLE IF NOT EXISTS native_owner_sessions (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  auth_method TEXT NOT NULL CHECK (auth_method IN ('admin_key','google')),
  access_token_hash TEXT NOT NULL UNIQUE,
  access_expires_at INTEGER NOT NULL,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  device_label TEXT,
  revoked_at INTEGER,
  revoke_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_native_owner_sessions_active
  ON native_owner_sessions(access_expires_at, refresh_expires_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_native_owner_sessions_owner
  ON native_owner_sessions(owner_email, created_at);

CREATE TABLE IF NOT EXISTS native_owner_google_nonces (
  nonce_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_native_owner_google_nonces_expiry
  ON native_owner_google_nonces(expires_at);
