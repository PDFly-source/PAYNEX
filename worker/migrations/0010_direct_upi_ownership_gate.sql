-- Direct UPI is eligible for checkout only after a merchant business account is explicitly reviewed.
ALTER TABLE merchants ADD COLUMN upi_account_type TEXT NOT NULL DEFAULT 'personal' CHECK(upi_account_type IN ('personal','business'));
ALTER TABLE merchants ADD COLUMN upi_ownership_verified INTEGER NOT NULL DEFAULT 0 CHECK(upi_ownership_verified IN (0,1));
