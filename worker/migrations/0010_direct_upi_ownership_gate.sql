-- Existing PAYNEX staging/production baselines may already contain upi_account_type.
-- Keep that field in the baseline schema; this migration adds only the ownership gate.
ALTER TABLE merchants ADD COLUMN upi_ownership_verified INTEGER NOT NULL DEFAULT 0 CHECK(upi_ownership_verified IN (0,1));
