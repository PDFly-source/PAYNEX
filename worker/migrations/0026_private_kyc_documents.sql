-- Private, encrypted KYC evidence records. Document bytes are AES-GCM encrypted before entering D1.
-- R2 is not enabled in this Cloudflare account; keep each encrypted object small and never expose public URLs.
CREATE TABLE IF NOT EXISTS merchant_kyc_documents (
  id TEXT PRIMARY KEY,
  applicant_email TEXT NOT NULL,
  merchant_id TEXT REFERENCES merchants(id) ON DELETE SET NULL,
  document_type TEXT NOT NULL CHECK(document_type IN ('identity','business','bank_ownership')),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL CHECK(mime_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 524288),
  sha256_hex TEXT NOT NULL,
  ciphertext_b64 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK(status IN ('pending_review','approved','rejected','more_info_required')),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_at TEXT,
  reviewer_email TEXT,
  review_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_merchant_kyc_documents_applicant
  ON merchant_kyc_documents(applicant_email,document_type,status,uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_merchant_kyc_documents_merchant
  ON merchant_kyc_documents(merchant_id,document_type,status);
