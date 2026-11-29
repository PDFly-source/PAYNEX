CREATE TABLE IF NOT EXISTS legacy_application_imports (
  legacy_source_id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL UNIQUE REFERENCES gateway_applications(id) ON DELETE CASCADE,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);
