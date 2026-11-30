-- Prevent the same external bank/UPI reference from settling multiple invoices.
CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_invoice_paid_reference
ON billing_invoices(paid_reference)
WHERE paid_reference IS NOT NULL;
