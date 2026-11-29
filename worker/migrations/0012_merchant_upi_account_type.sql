-- Persist the merchant's declared UPI account category separately from ownership verification.
ALTER TABLE merchants ADD COLUMN upi_account_type TEXT NOT NULL DEFAULT 'personal' CHECK (upi_account_type IN ('personal','business'));
