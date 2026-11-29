CREATE TABLE IF NOT EXISTS localproof_devices (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  public_key_jwk TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','revoked')),
  enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
  activated_at TEXT,
  revoked_at TEXT,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_localproof_devices_merchant_status
  ON localproof_devices(merchant_id,status);

CREATE TABLE IF NOT EXISTS localproof_challenges (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES localproof_devices(id) ON DELETE CASCADE,
  nonce_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_localproof_challenges_device
  ON localproof_challenges(device_id,expires_at);

CREATE TABLE IF NOT EXISTS localproof_observations (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES localproof_devices(id) ON DELETE CASCADE,
  event_uuid TEXT NOT NULL,
  amount_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'INR',
  direction TEXT NOT NULL CHECK(direction IN ('credit','debit','unknown')),
  package_name TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  parser_version TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  match_state TEXT NOT NULL DEFAULT 'unmatched' CHECK(match_state IN ('unmatched','possible_match','review')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(device_id,event_uuid)
);
CREATE INDEX IF NOT EXISTS idx_localproof_observations_merchant
  ON localproof_observations(merchant_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_localproof_observations_match
  ON localproof_observations(merchant_id,match_state,created_at DESC);

CREATE TABLE IF NOT EXISTS localproof_audit_logs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  device_id TEXT REFERENCES localproof_devices(id) ON DELETE SET NULL,
  observation_id TEXT REFERENCES localproof_observations(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
