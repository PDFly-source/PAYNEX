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
