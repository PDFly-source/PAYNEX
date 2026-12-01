-- LocalProof stores only signed, minimised Android notification observations.
-- Device events are reconciliation hints and never authoritative payment confirmations.
CREATE TABLE IF NOT EXISTS localproof_devices (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Android device',
  public_key_jwk TEXT NOT NULL,
  key_thumbprint TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','revoked')),
  enrolled_at TEXT,
  last_seen_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS localproof_nonces (
  device_id TEXT NOT NULL REFERENCES localproof_devices(id) ON DELETE CASCADE,
  nonce_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(device_id,nonce_hash)
);
CREATE TABLE IF NOT EXISTS localproof_observations (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES localproof_devices(id) ON DELETE CASCADE,
  event_uuid TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source='android_notification_observation'),
  source_package TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  amount_minor INTEGER CHECK(amount_minor IS NULL OR amount_minor > 0),
  direction TEXT NOT NULL DEFAULT 'unknown' CHECK(direction IN ('credit','debit','unknown')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK(currency='INR'),
  observed_at TEXT NOT NULL,
  utr_hash TEXT,
  canonical_payload_hash TEXT NOT NULL,
  match_state TEXT NOT NULL DEFAULT 'unmatched' CHECK(match_state IN ('unmatched','possible_match','awaiting_bank_confirmation','ignored')),
  matched_transaction_id TEXT REFERENCES transactions(id),
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(device_id,event_uuid)
);
CREATE TABLE IF NOT EXISTS localproof_audit_events (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES localproof_devices(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK(action IN ('device_enrolled','device_revoked','observation_received','observation_rejected','observation_matched')),
  resource_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_localproof_devices_merchant_status ON localproof_devices(merchant_id,status);
CREATE INDEX IF NOT EXISTS idx_localproof_observations_merchant_received ON localproof_observations(merchant_id,received_at);
CREATE INDEX IF NOT EXISTS idx_localproof_nonces_expiry ON localproof_nonces(expires_at);
