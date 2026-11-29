-- Immutable, idempotent credit records for refunded invoice line items.
CREATE TABLE IF NOT EXISTS billing_invoice_item_credits (
  invoice_item_id TEXT PRIMARY KEY REFERENCES billing_invoice_items(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
