-- Ensure a transaction event is queued at most once per endpoint.
CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_delivery_event_unique
ON webhook_deliveries(endpoint_id, transaction_id, event_type);
