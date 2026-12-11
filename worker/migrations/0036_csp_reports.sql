-- CSP violation reports (report-only observation window). Additive and idempotent.
--
-- Privacy: a row holds a sanitised directive name, a document *path* with the query
-- string removed, an origin (scheme://host) or a bare scheme for blocked URIs, an
-- optional source path and line number, and a truncated hash of the sample. No
-- cookie, no header dump, no IP address, no user agent and no raw payload is stored,
-- so a row cannot be replayed or used to identify a person.
CREATE TABLE IF NOT EXISTS csp_reports (
  id TEXT PRIMARY KEY,
  received_at INTEGER NOT NULL,
  disposition TEXT,
  effective_directive TEXT,
  blocked_origin TEXT,
  document_path TEXT,
  source_file TEXT,
  line_number INTEGER,
  sample_sha256 TEXT,
  report_count INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_csp_reports_received_at ON csp_reports(received_at);
CREATE INDEX IF NOT EXISTS idx_csp_reports_directive ON csp_reports(effective_directive);
