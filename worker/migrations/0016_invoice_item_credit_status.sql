-- Add refund-credit state to invoice line items after the base billing tables exist.
ALTER TABLE billing_invoice_items
ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
CHECK(status IN ('active','credited'));
