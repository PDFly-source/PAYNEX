-- A single bank credit may be consumed only once per merchant.
-- Partial indexes preserve unmatched/review records while preventing replay.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_matched_ref_once
ON reconciliation_items (merchant_id, external_reference)
WHERE item_status = 'matched'
  AND external_reference IS NOT NULL
  AND external_reference <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_matched_transaction_once
ON reconciliation_items (merchant_id, transaction_id)
WHERE item_status = 'matched'
  AND transaction_id IS NOT NULL;
