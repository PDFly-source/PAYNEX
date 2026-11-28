# PAYNEX Automatic Verification & Reconciliation Engine

## Purpose
PAYNEX owns the verification orchestration, evidence checks, idempotency, risk flags, reconciliation queues, audit trail and fulfilment. The payment provider remains the authoritative source for whether money was actually received.

## Automated controls

1. **Provider evidence gate** — only an authenticated server-to-server provider response or correctly verified provider webhook can qualify as payment evidence.
2. **Exact-match checks** — PAYNEX transaction reference, provider order reference, provider transaction reference, amount in minor units and currency must match the original transaction.
3. **Fail-closed state mapping** — unknown provider states remain pending; client redirects, QR screenshots, SMS and UPI intent launch do not prove payment.
4. **Idempotency and replay protection** — provider event IDs are stored uniquely; duplicate callbacks must not create a second fulfilment.
5. **Automatic fulfilment** — only after the transaction is marked verified does the existing fulfilment engine activate eligible subscriptions or record purchases.
6. **Scheduled reconciliation monitor** — every scheduled run scans pending transactions older than five minutes, opens one reconciliation case per transaction and creates a medium-severity delayed-confirmation flag.
7. **Admin visibility** — authenticated admin endpoints expose open reconciliation cases and risk flags.
8. **Auditability** — verification attempts and case records retain provider, outcome and reason code without storing raw secrets or payment credentials.

## Important current limitation

The scheduled monitor queries Paytm's v3 Order Status API for pending Paytm transactions when the merchant credentials are configured. Paytm's v1 initiation, WebCrypto checksum handling, signed callback validation, server-side status polling and hosted JS Checkout are implemented in `worker/src/providers/paytm.js` and `worker/src/index.js`. Paytm remains disabled by default and can be enabled only for the configured PAYNEX-owned merchant record. PhonePe and Cashfree adapters are not implemented yet. The generic provider contract is in `worker/src/providers/contract.js`.

No system can prove a bank transfer solely from a customer screenshot or a PAYNEX-generated reference. If a provider API/webhook is unavailable, the transaction remains pending and is surfaced for reconciliation.

## Database migration

Apply `worker/migrations/0008_verification_monitor.sql` to the D1 database before deploying this branch. It creates the monitoring tables and adds `transactions.provider_code` for explicit provider routing. Command from the `worker` directory:

`npm run db:migrate:verification`

Do not deploy the Worker code before applying the migration. Do not apply this migration to production until reviewed and backed up.

## Admin endpoints

- `GET /api/admin/reconciliation?status=open`
- `GET /api/admin/risk-flags`
- `GET /api/admin/verification-attempts?transaction_id=<uuid>`
- `POST /api/admin/reconciliation/<case-id>/investigate` with an audit note
- `POST /api/admin/reconciliation/<case-id>/resolve` with an audit note
- `POST /api/admin/reconciliation/<case-id>/ignore` with an audit note
- `POST /api/admin/risk-flags/<flag-id>/review` with an audit note
- `POST /api/admin/risk-flags/<flag-id>/dismiss` with an audit note

All action endpoints require the admin token and record an audit log. Resolving or ignoring a case does not change the payment status.

Both require the configured `x-admin-token` secret. These endpoints are not merchant-facing.

## Production enablement gate

- Written provider onboarding approval and settlement eligibility.
- Correct provider adapter based on official current API docs.
- Sandbox tests for signature/checksum, status query, duplicate events, replay, mismatch, delayed callback and refunds.
- D1 migration applied and verified.
- Worker secrets configured through Cloudflare secrets, never source control.
- Production smoke tests and reconciliation report checks completed.
