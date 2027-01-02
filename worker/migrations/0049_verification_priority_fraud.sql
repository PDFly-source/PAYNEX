-- Verification priority + fraud hardening (2027-01-02).
-- Owner priority: 1) trusted notification instant auto-confirm,
-- 2) UTR ID only when notification fails, 3) screenshot OCR only
-- when UTR has a problem. Any one proof confirms exactly once;
-- cross-proof duplicates (notification+UTR+screenshot of the same
-- payment) are idempotent and never double-ledger/webhook.
--
-- This migration is index-only and fully idempotent
-- (CREATE INDEX IF NOT EXISTS): safe to re-run on every deploy.
-- It supports, at the storage layer:
--  - global duplicate-UTR checks across orders/ledger/evidence/
--    verifications/bank-matches/screenshots/personal lane
--  - duplicate screenshot image (SHA-256) replay block
--  - per-order verification-attempt rate limiting (15-min window)
--  - suspicious-review + audit-log lookups by order/action
-- Honesty unchanged: bank_verified stays 0 everywhere; no index or
-- label here is bank verification.

CREATE INDEX IF NOT EXISTS idx_owner_orders_utr_hash_all
  ON owner_orders(utr_hash) WHERE utr_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_owner_ledger_entries_utr
  ON owner_ledger_entries(utr_hash) WHERE utr_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_owner_evidence_amount_observed
  ON owner_evidence(merchant_id, amount_minor, observed_at);
CREATE INDEX IF NOT EXISTS idx_owner_payment_verifications_rate
  ON owner_payment_verifications(merchant_id, order_id, outcome, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_bank_matches_utr
  ON owner_bank_matches(utr_hash, status) WHERE utr_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_owner_screenshot_proofs_sha
  ON owner_screenshot_proofs(merchant_id, sha256_hex);
CREATE INDEX IF NOT EXISTS idx_owner_screenshot_proofs_utr
  ON owner_screenshot_proofs(utr_hash, verification_status)
  WHERE utr_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_owner_utr_reviews_order
  ON owner_utr_reviews(merchant_id, order_id, status, created_at DESC);
