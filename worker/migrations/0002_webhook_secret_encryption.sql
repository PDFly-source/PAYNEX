-- Apply once to the existing PAYNEX D1 database.
ALTER TABLE webhook_endpoints ADD COLUMN secret_encrypted TEXT;
