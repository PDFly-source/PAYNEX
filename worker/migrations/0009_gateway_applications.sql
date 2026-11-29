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
