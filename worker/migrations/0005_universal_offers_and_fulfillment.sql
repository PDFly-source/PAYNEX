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
