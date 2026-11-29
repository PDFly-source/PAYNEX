ALTER TABLE gateway_applications ADD COLUMN legacy_source_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_gateway_applications_legacy_source ON gateway_applications(legacy_source_id) WHERE legacy_source_id IS NOT NULL;
