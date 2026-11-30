-- Backfill legacy merchant UPI profiles into the Mode A/B/C onboarding table.
-- This is additive and deliberately never marks UPI ownership as verified.
-- Existing applicant-submitted onboarding values always take precedence.
WITH ranked_merchants AS (
  SELECT
    lower(trim(email)) AS applicant_email,
    id AS merchant_id,
    NULLIF(trim(upi_id), '') AS upi_id,
    CASE WHEN upi_account_type = 'business' THEN 'business' ELSE 'personal' END AS upi_account_type,
    ROW_NUMBER() OVER (
      PARTITION BY lower(trim(email))
      ORDER BY datetime(created_at) DESC, id
    ) AS row_number
  FROM merchants
  WHERE email IS NOT NULL AND trim(email) <> ''
)
INSERT INTO merchant_mode_onboarding (
  applicant_email,
  merchant_id,
  upi_id,
  upi_account_type,
  upi_review_status,
  updated_at
)
SELECT
  applicant_email,
  merchant_id,
  upi_id,
  upi_account_type,
  CASE WHEN upi_id IS NULL THEN 'not_submitted' ELSE 'pending_review' END,
  datetime('now')
FROM ranked_merchants
WHERE row_number = 1
ON CONFLICT(applicant_email) DO UPDATE SET
  merchant_id = COALESCE(merchant_mode_onboarding.merchant_id, excluded.merchant_id),
  upi_id = CASE
    WHEN merchant_mode_onboarding.upi_id IS NULL OR trim(merchant_mode_onboarding.upi_id) = ''
      THEN excluded.upi_id
    ELSE merchant_mode_onboarding.upi_id
  END,
  upi_account_type = CASE
    WHEN merchant_mode_onboarding.upi_id IS NULL OR trim(merchant_mode_onboarding.upi_id) = ''
      THEN excluded.upi_account_type
    ELSE merchant_mode_onboarding.upi_account_type
  END,
  upi_review_status = CASE
    WHEN merchant_mode_onboarding.upi_id IS NULL OR trim(merchant_mode_onboarding.upi_id) = ''
      THEN excluded.upi_review_status
    ELSE merchant_mode_onboarding.upi_review_status
  END,
  updated_at = datetime('now');
