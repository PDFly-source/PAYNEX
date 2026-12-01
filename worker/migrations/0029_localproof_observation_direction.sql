-- Preserve whether the notification parser observed a credit, debit or ambiguous direction.
-- Direction remains untrusted device metadata and never authorises payment state transitions.
ALTER TABLE localproof_observations
ADD COLUMN direction TEXT NOT NULL DEFAULT 'unknown'
CHECK(direction IN ('credit','debit','unknown'));
