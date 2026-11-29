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


PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS ledger_accounts (merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, account_code TEXT NOT NULL, account_name TEXT NOT NULL, account_type TEXT NOT NULL CHECK(account_type IN ('asset','liability','equity','income','expense')), currency TEXT NOT NULL DEFAULT 'INR', created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (merchant_id,account_code,currency));
CREATE TABLE IF NOT EXISTS ledger_journals (id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE, transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id), source TEXT NOT NULL, evidence_type TEXT NOT NULL, evidence_reference_hash TEXT NOT NULL, currency TEXT NOT NULL, total_minor INTEGER NOT NULL CHECK(total_minor>0), status TEXT NOT NULL DEFAULT 'posted' CHECK(status='posted'), posted_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(id,merchant_id));
CREATE INDEX IF NOT EXISTS idx_ledger_journals_merchant_posted ON ledger_journals(merchant_id,posted_at DESC);
CREATE TABLE IF NOT EXISTS ledger_entries (id TEXT PRIMARY KEY, journal_id TEXT NOT NULL, merchant_id TEXT NOT NULL, account_code TEXT NOT NULL, currency TEXT NOT NULL, side TEXT NOT NULL CHECK(side IN ('debit','credit')), amount_minor INTEGER NOT NULL CHECK(amount_minor>0), created_at TEXT NOT NULL DEFAULT (datetime('now')), FOREIGN KEY(journal_id,merchant_id) REFERENCES ledger_journals(id,merchant_id), FOREIGN KEY(merchant_id,account_code,currency) REFERENCES ledger_accounts(merchant_id,account_code,currency), UNIQUE(journal_id,account_code));
CREATE INDEX IF NOT EXISTS idx_ledger_entries_merchant ON ledger_entries(merchant_id,journal_id);
CREATE TRIGGER IF NOT EXISTS ledger_journals_no_update BEFORE UPDATE ON ledger_journals BEGIN SELECT RAISE(ABORT,'ledger journals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_journals_no_delete BEFORE DELETE ON ledger_journals BEGIN SELECT RAISE(ABORT,'ledger journals are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_update BEFORE UPDATE ON ledger_entries BEGIN SELECT RAISE(ABORT,'ledger entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_entries_no_delete BEFORE DELETE ON ledger_entries BEGIN SELECT RAISE(ABORT,'ledger entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS ledger_accounts_no_delete BEFORE DELETE ON ledger_accounts BEGIN SELECT RAISE(ABORT,'ledger accounts cannot be deleted'); END;
