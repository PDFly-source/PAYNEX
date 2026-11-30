-- Merchant attestation is deliberately separate from bank/provider verification.
-- It never changes payment_attempts.status or orders.status and cannot trigger paid webhooks.
CREATE TABLE IF NOT EXISTS merchant_payment_confirmations (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_attempt_id TEXT NOT NULL UNIQUE REFERENCES payment_attempts(id) ON DELETE CASCADE,
  merchant_reference TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(length(currency)=3),
  credited_at TEXT NOT NULL,
  attestation_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'merchant_confirmed' CHECK(status='merchant_confirmed'),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id,merchant_reference)
);
CREATE INDEX IF NOT EXISTS idx_merchant_payment_confirmations_order
  ON merchant_payment_confirmations(merchant_id,order_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_merchant_payment_confirmations_reference
  ON merchant_payment_confirmations(merchant_id,merchant_reference);
