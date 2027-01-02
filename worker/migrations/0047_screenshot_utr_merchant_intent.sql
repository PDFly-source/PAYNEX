-- Screenshot/UTR verification + Merchant Intent Mode (2027-01-02).
-- Additive, apply once (deploy workflows probe
-- owner_settings.merchant_intent_enabled and skip when present;
-- SQLite has no ADD COLUMN IF NOT EXISTS).
--
-- Honesty invariants unchanged:
--  - bank_verified stays 0 everywhere. Screenshot/UTR auto-confirm is
--    labelled 'Auto-confirmed • Screenshot/UTR matched' and is NOT bank
--    verification: a fake/edited screenshot or an invented 12-digit UTR
--    that matches exact amount + unique UTR + payee can confirm an order
--    the owner was not paid for. The toggle defaults ON because the
--    owner explicitly asked for automatic confirmation; the risk note
--    is returned with settings and shown in the app/checkout.
--  - Merchant Intent Mode does not override NPCI rules. App-to-app
--    intent to a PERSONAL VPA stays blocked-able (NPCI P2P-intent rule
--    since 1 Apr 2024). The no-block route is a real merchant/business
--    VPA (free Paytm/PhonePe/GPay Business account the owner obtains
--    themselves) used with merchant intent parameters (mc/orgid/mode).
--    PAYNEX charges no PSP fee and never holds funds; the merchant
--    provider's own terms/fees, if any, are between owner and provider.
--  - merchant_verified_at is OWNER-attested (the owner confirms the VPA
--    is their verified business account). PAYNEX cannot verify a VPA
--    with NPCI or the provider.

ALTER TABLE owner_settings ADD COLUMN auto_confirm_screenshot_utr_enabled
  INTEGER NOT NULL DEFAULT 1 CHECK(auto_confirm_screenshot_utr_enabled IN (0,1));
ALTER TABLE owner_settings ADD COLUMN merchant_intent_enabled
  INTEGER NOT NULL DEFAULT 0 CHECK(merchant_intent_enabled IN (0,1));
ALTER TABLE owner_settings ADD COLUMN merchant_vpa TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_name TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_mcc TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_orgid TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_provider TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_verified_at TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_last_test_at TEXT;
ALTER TABLE owner_settings ADD COLUMN merchant_last_test_status TEXT;

-- Per-order snapshot of how it collects, so toggling Merchant Intent
-- Mode never rewrites an already-issued order/checkout.
ALTER TABLE owner_orders ADD COLUMN collection_mode
  TEXT NOT NULL DEFAULT 'personal_qr'
  CHECK(collection_mode IN ('personal_qr','merchant_intent'));
ALTER TABLE owner_orders ADD COLUMN merchant_mcc TEXT;
ALTER TABLE owner_orders ADD COLUMN merchant_orgid TEXT;

-- Screenshot proofs gain OCR-extracted fields (extracted on-device by
-- ML Kit in the owner app, or supplied by the payer at checkout; the
-- server does NO OCR and never claims it did). Full OCR text is not
-- stored — extracted fields only.
ALTER TABLE owner_screenshot_proofs ADD COLUMN source TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE owner_screenshot_proofs ADD COLUMN utr_hash TEXT;
ALTER TABLE owner_screenshot_proofs ADD COLUMN extracted_amount_minor INTEGER;
ALTER TABLE owner_screenshot_proofs ADD COLUMN extracted_payee_vpa TEXT;
ALTER TABLE owner_screenshot_proofs ADD COLUMN extracted_payee_name TEXT;
ALTER TABLE owner_screenshot_proofs ADD COLUMN extracted_paid_at TEXT;
ALTER TABLE owner_screenshot_proofs ADD COLUMN ocr_engine TEXT;
ALTER TABLE owner_screenshot_proofs ADD COLUMN verification_status TEXT;

-- One row per Screenshot/UTR verification attempt (checkout or owner).
-- outcome: auto_confirmed | already_confirmed | review | duplicate_utr
--          | amount_mismatch | payee_mismatch | time_mismatch
--          | screenshot_stored_review | invalid
-- The partial unique index makes a second auto-confirmation on the same
-- UTR impossible at the storage layer; ledger (order_id UNIQUE) and
-- webhook event (order_id+event_type UNIQUE) stay exactly-once via the
-- single pending/observed -> confirmed transition.
CREATE TABLE IF NOT EXISTS owner_payment_verifications (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  order_id TEXT,
  source TEXT NOT NULL CHECK(source IN
    ('checkout_utr','checkout_screenshot','owner_utr','owner_screenshot')),
  utr_hash TEXT,
  utr_masked TEXT,
  claimed_amount_minor INTEGER,
  extracted_amount_minor INTEGER,
  extracted_payee_vpa TEXT,
  extracted_payee_name TEXT,
  extracted_paid_at TEXT,
  payee_match INTEGER CHECK(payee_match IN (0,1)),
  ocr_engine TEXT,
  screenshot_id TEXT,
  outcome TEXT NOT NULL,
  reason TEXT,
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_payment_verifications_order
  ON owner_payment_verifications(merchant_id, order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_payment_verifications_utr
  ON owner_payment_verifications(merchant_id, utr_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_payment_verifications_utr_confirmed
  ON owner_payment_verifications(merchant_id, utr_hash)
  WHERE utr_hash IS NOT NULL AND outcome = 'auto_confirmed';
