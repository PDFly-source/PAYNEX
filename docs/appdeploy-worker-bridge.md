# AppDeploy ↔ PAYNEX Worker bridge

## Source of truth

The Cloudflare Worker and D1 remain authoritative for merchants, API keys, payment links, transactions, refunds, provider events and entitlements. AppDeploy owns the web session and presentation layer only. AppDeploy application records may store a Worker merchant ID mapping and an encrypted copy of the one-time-issued merchant API key for server-side proxy calls; they must never become a second payment ledger.

## Existing Worker contract used by the bridge

- `GET /health` — connectivity/readiness check.
- `POST /api/admin/merchants` — creates a pending D1 merchant.
- `GET /api/admin/merchants?status=pending|active|suspended` — admin merchant listing.
- `POST /api/admin/merchants/:id/approve` — activates the D1 merchant and returns its initial API key once.
- `POST /api/admin/merchants/:id/issue-key` — issues a dedicated bridge API key for an already-active merchant without revoking any existing merchant keys.
- `POST /api/admin/merchants/:id/suspend` and `/reactivate` — D1 merchant lifecycle.
- Merchant-scoped `GET /api/v1/summary` and `GET /api/v1/transactions` — authenticated using the D1-issued merchant API key.

All `/api/admin/*` calls require `x-admin-token` and the Worker secret `ADMIN_API_TOKEN`. The AppDeploy backend must hold the same value as encrypted secret `PAYNEX_WORKER_ADMIN_TOKEN`. Never expose it to frontend code.

## Secret setup

1. Generate a high-entropy random token (at least 32 random bytes).
2. Set it as the Cloudflare Worker secret `ADMIN_API_TOKEN`.
3. Enter the exact same value in AppDeploy's secure secret-entry form as `PAYNEX_WORKER_ADMIN_TOKEN`.
4. Generate a separate 32-byte random encryption key and store it only as AppDeploy secret `PAYNEX_BRIDGE_ENCRYPTION_KEY`.
5. Never paste either value into chat, source control, frontend code, logs or screenshots.

## Safety rules

- Do not change existing checkout, UPI intent, webhook, idempotency or transaction state behavior.
- App approval is not PSP approval. Worker merchant activation only permits the existing merchant API; it does not enable bank/PSP verification.
- No API key is returned to the admin browser. The bridge encrypts a dedicated Worker-issued key at rest and offers the merchant a one-time reveal, while retaining only the encrypted value for server-side proxying. Existing merchant API keys are preserved.
- AppDeploy user ID ↔ Worker merchant ID mapping is explicit and created only by a successful server-side admin action.
- Worker failures leave the AppDeploy application unapproved and retryable; retries must reconcile against the Worker merchant list by exact email before creating another merchant.
- Only Worker-verified transactions can activate subscriptions. Screenshots, UPI app returns and client callbacks remain non-authoritative.

## Verification

Run `cd worker && npm test`. These regression tests assert the existing Worker admin-auth boundary, merchant provisioning/approval endpoints, pending checkout policy and signed-provider verification guard remain present.
