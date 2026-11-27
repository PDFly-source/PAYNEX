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
