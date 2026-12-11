-- Supports the retention sweep in src/rate-limits.js. Additive and idempotent.
CREATE INDEX IF NOT EXISTS idx_rate_limits_window_started_at ON rate_limits(window_started_at);
