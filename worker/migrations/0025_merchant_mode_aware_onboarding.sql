-- Mode-aware onboarding: shared KYC plus separate A/B/C eligibility and evidence states.
-- Evidence references are metadata only; never store raw identity numbers or document contents here.
-- Applicant email allows onboarding to start before an approved merchant row exists.
CREATE TABLE IF NOT EXISTS merchant_mode_onboarding (
  applicant_email TEXT PRIMARY KEY,
  merchant_id TEXT REFERENCES merchants(id) ON DELETE SET NULL,
  identity_type TEXT NOT NULL DEFAULT 'individual' CHECK(identity_type IN ('individual','freelancer','proprietorship','partnership','llp','private_limited','other')),
  identity_review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(identity_review_status IN ('not_submitted','pending_review','approved','rejected','more_info_required')),
  business_review_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(business_review_status IN ('not_submitted','pending_review','approved','rejected','more_info_required')),
  selected_modes_json TEXT NOT NULL DEFAULT '["A","B","C"]',
  mode_a_status TEXT NOT NULL DEFAULT 'not_submitted' CHECK(mode_a_status IN ('not_submitted','pending_review','approved_manual','rejected','more_info_required')),
  mode_b_status TEXT NOT NULL DEFAULT 'not_submitted' CHECK(mode_b_status IN ('not_submitted','pending_review','approved_manual','rejected','more_info_required')),
  mode_c_status TEXT NOT NULL DEFAULT 'not_submitted' CHECK(mode_c_status IN ('not_submitted','pending_review','approved','rejected','more_info_required')),
  upi_id TEXT,
  upi_account_type TEXT NOT NULL DEFAULT 'personal' CHECK(upi_account_type IN ('personal','business')),
  upi_review_status TEXT NOT NULL DEFAULT 'not_submitted' CHECK(upi_review_status IN ('not_submitted','pending_review','approved','rejected','more_info_required')),
  statement_source TEXT NOT NULL DEFAULT 'none' CHECK(statement_source IN ('none','csv_upload','bank_feed')),
  provider_code TEXT,
  kyc_evidence_refs_json TEXT NOT NULL DEFAULT '{}',
  compliance_ack_at TEXT,
  submitted_at TEXT,
  reviewed_at TEXT,
  review_note TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_merchant_mode_onboarding_review
  ON merchant_mode_onboarding(identity_review_status,business_review_status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_merchant_mode_onboarding_merchant
  ON merchant_mode_onboarding(merchant_id);
