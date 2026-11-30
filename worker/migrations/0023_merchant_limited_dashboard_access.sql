-- Limited dashboard access is an onboarding workspace only, never live merchant approval.
CREATE TABLE IF NOT EXISTS merchant_limited_access (
  merchant_id TEXT PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
  granted_by TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 5 AND 1000),
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_by TEXT,
  revoked_at TEXT,
  CHECK((revoked_at IS NULL AND revoked_by IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_merchant_limited_access_active
  ON merchant_limited_access(revoked_at, granted_at DESC);
