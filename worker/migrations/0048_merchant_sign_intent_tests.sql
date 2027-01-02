-- Merchant sign (provider-issued only) + per-app intent test matrix.
-- Additive, apply once (deploy workflows probe
-- owner_settings.merchant_sign and skip when present; SQLite has no
-- ADD COLUMN IF NOT EXISTS).
--
-- Honesty invariants unchanged:
--  - merchant_sign / owner_orders.merchant_sign hold ONLY a signature
--    the owner copied from their PSP/acquiring bank/gateway. PAYNEX
--    never generates, derives or guesses orgid/sign. A signed intent
--    is mode=05 (secure intent) / secure QR mode=02; unsigned merchant
--    intent is mode=04, merchant QR mode=01. A sign copied from a
--    static QR may not validate for a different amount/reference.
--  - owner_intent_tests rows are OWNER-REPORTED Rs1 test outcomes per
--    payer app (success/blocked/failed), defaulting to the owner's
--    real system: personal QR-first with personal intent as a
--    secondary route (merchant mode is optional/future only). They never mark an order
--    paid and are not bank verification (bank_verified stays 0).
--  - NPCI P2P-intent rule unchanged: personal-VPA app-to-app intent
--    stays blocked-able; open-source code cannot bypass NPCI/PSP.

ALTER TABLE owner_settings ADD COLUMN merchant_sign TEXT;
ALTER TABLE owner_orders ADD COLUMN merchant_sign TEXT;

CREATE TABLE IF NOT EXISTS owner_intent_tests (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  app_package TEXT NOT NULL,
  app_label TEXT,
  status TEXT NOT NULL CHECK(status IN ('success','blocked','failed')),
  collection_mode TEXT NOT NULL DEFAULT 'personal_qr'
    CHECK(collection_mode IN ('personal_qr','merchant_intent')),
  amount_minor INTEGER,
  reference TEXT,
  note TEXT,
  bank_verified INTEGER NOT NULL DEFAULT 0 CHECK(bank_verified = 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_intent_tests_app
  ON owner_intent_tests(merchant_id, app_package, created_at DESC);
