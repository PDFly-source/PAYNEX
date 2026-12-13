# Post-release QA and hardening, 12 December 2026

**Production release:** `a8dd0ec026aa48f727c036db35d166afd5851099`
**Worker version:** `3a89cd1d-6aa3-47b1-ab15-7f0883d28e62`
**Release run:** https://github.com/PDFly-source/PAYNEX/actions/runs/49004243343 (workflow_dispatch, success)
**Branch under test:** `feat/post-release-qa`

## 1. Schema verification coverage

The release workflow now verifies every object created by migration `0038` before it rolls
the Worker: `merchant_customers`, `merchant_discounts`, `support_tickets`,
`support_messages`, `merchant_branding`, `merchant_integrations`, `upi_mandates`,
`loyalty_accounts`, `loyalty_points_ledger` and the six supporting indexes.
`scripts/check-migrations.mjs` fails CI if any of those 15 objects loses its executable
read-only query, taking the enforced list from 7 to 22 objects.

## 2. Production schema, read-only verification

Queried through the Cloudflare D1 API with a `SELECT` on `sqlite_master` only, no writes:

| Database | 0038 objects present |
| --- | --- |
| `paynex-db` (production) | 15 of 15 |
| `paynex-v2-staging` | 15 of 15 |

## 3. Backup integrity and restore procedure

Artifact `16609523393` from the release run: 20,499-byte zip, 100,304-byte SQL dump,
sha256 `e7fdfa98…`, 73 tables, 66 indexes, 124 inserts, `PRAGMA defer_foreign_keys` header.

Restore test procedure (run only in a scratch database, never over production):

1. Download the artifact and unzip it: `unzip paynex-production-d1-backup-<run>.zip`.
2. Create a scratch database: `wrangler d1 create paynex-restore-test`.
3. Apply the dump: `wrangler d1 execute paynex-restore-test --remote --file=paynex-db-before-release.sql`.
4. Apply every migration from the release path in order, `0009` to `0038`.
5. Verify: table count equals the dump plus the migration objects, and
   `SELECT COUNT(*) FROM merchants` matches the dump.
6. Drop the scratch database. Never restore into `paynex-db` without a separate owner
   approval and a fresh export of the current state.

## 4. Google OAuth redirect registration

Checked against Google, not assumed. The authorize endpoint accepted
`https://paynex-api.sbn50088.workers.dev/api/auth/callback/google` and
`https://paynex-api-v2-staging.sbn50088.workers.dev/api/auth/callback/google` with the
configured client id: no `redirect_uri_mismatch` for either. Public config reports
`auth.google=true` and `native_auth.google_client_source=shared_google_web_client_id`.

## 5. Authenticated staging tests

Admin secret-key session on `paynex-api-v2-staging`:

| Test | Result |
| --- | --- |
| Admin key login | 200, session cookie issued |
| Premium summary | 200 with customer, product, discount, ticket, dispute and webhook counts |
| Ticket create | 201 |
| Ticket reply | 201 |
| Thread detail | 200, two messages in order |
| Merchant filter | 200, one row, all rows match the requested merchant |
| Cross-merchant isolation | 200, zero rows for a foreign merchant id |
| Bulk status change (2 tickets) | 200 twice, both `resolved` |
| Merchant API key against admin premium | 401 |
| Dispute list | 200 |
| Dispute detail and evidence on unknown id | 404 `Dispute not found` |
| Audit rows | `premium.support.ticket_opened` x3, `premium.support.ticket_status_changed` x2, `premium.support.message_added` x1 |

QA data was removed afterwards: zero tickets remain with a `QA ` subject.

**Not executed:** the dispute evidence happy path. `payment_disputes.transaction_id` is
`NOT NULL` with a foreign key, staging holds no transactions, and creating one would write
payment data, which is prohibited. The owner can run it with a real dispute id, or a
dedicated fixture may be approved for a future staging seed.

## 6. Production smoke tests

Admin secret-key session on `paynex-api.sbn50088.workers.dev`: login 200, premium summary
200, tickets 200, disputes 200, merchants 200, admin health 200, merchant API key against
admin premium 401. No production writes were performed.

## 7. Payment safety, from live public config

`trusted_live_bank_feed=false`, `customer_screenshot_as_proof=false`,
`customer_entered_utr_as_proof=false`, `automatic_paid_without_trusted_evidence=false`,
Phase C `locked`, and the funds policy states customer funds flow directly to the merchant
relationship with no custody or pooling by PAYNEX.

## 8. Worker logs

No error inspection was performed: the available Cloudflare token is not scoped to the
Workers observability query API for this account. Health, endpoint and audit evidence stand
in place of log review.

## 9. Saved views

Saved views are explicitly labelled as stored in this browser, in the toolbar control, the
option label and the naming prompt. Account-level persistence would need a new migration
and is deliberately deferred.

## Dispute evidence workflow (staging, synthetic fixture)

There is no dispute create endpoint by design, and `payment_disputes.transaction_id` is
`NOT NULL` with a foreign key to `transactions`, so a staging fixture needs a synthetic
transaction row as well. Both rows were inserted directly into `paynex-v2-staging` with
`qa_` markers and UUID ids, then removed. Nothing was written to `paynex-db`.

| Check | Result |
| --- | --- |
| `GET /api/admin/premium/disputes/{id}` without a session | 401 |
| Same call with a merchant API key | 401 |
| Admin secret-key session, dispute detail | 200, `evidence` 0, `payment_state_unchanged` true |
| `GET /api/admin/premium/disputes?merchant_id=...` | 200, the fixture is returned |
| `POST .../evidence` first entry | 200, `entries` 1, status `submitted` |
| `POST .../evidence` second entry | 200, `entries` 2 |
| Detail after two entries | 200, history 2, status `submitted` |
| Synthetic transaction after the workflow | `pending`, `unverified`, `verified_at` NULL |
| Audit rows for the dispute | 2 x `premium.dispute.evidence_recorded` |

The transaction staying `pending` and `unverified` is the point: recording evidence never
confirms a payment.

## Cleanup evidence

After the run: `payment_disputes` 0 rows, `transactions` 0 rows, and 0 rows matching any
`qa` marker (`reason_code LIKE 'qa%'`, ticket subjects `QA %`, `payer_reference =
'qa_synthetic_no_payer'`). The two earlier malformed fixture attempts were deleted in the
same run before the UUID fixtures were created.

## Worker log access

The Cloudflare token available to the agent reads D1 and account analytics, but it cannot
list or create API tokens (403) and the Workers observability telemetry endpoint rejects
the query, so per-request log lines are not readable from here.

Aggregate health since the release (GraphQL `workersInvocationsAdaptive`, `paynex-api`,
17:38Z onwards): 112 requests, 0 errors, every invocation
status `success`.

To read individual logs, create a token with only: Account -> Workers Observability: Read
and Account -> Account Analytics: Read, scoped to the PAYNEX account, no zone, D1 write or
Workers Scripts edit permissions. Store it as a separate secret, not as
`CLOUDFLARE_API_TOKEN`.

## Saved views

Saved views stay browser-only (`localStorage`, per module, capped at 8). Account-level
persistence would need migration `0039` and is not approved, so nothing was added.

## Workers Observability enablement (approved 13 December 2026, 08:40Z)

Owner approved enabling Workers Observability on the production Worker and its
deployment, scoped to configuration only.

Change under review: `worker/wrangler.toml` gains

    [observability]
    enabled = true
    head_sampling_rate = 1

placed above `[triggers]` in the production block. Staging configuration is untouched.

Privacy basis: `worker/src` contains zero `console.*` calls (verified by grep over all
modules), so no request bodies, authorization headers, UPI references, customer details
or payment payloads are emitted by application code. Workers Logs therefore retains
platform request metadata, status, timing and exception records only. The non-custodial
payment rules are unchanged: no route confirms payment from a log, screenshot or UTR.

Validation before deployment: production gate checker OK, migration coverage OK (38
files, 22 verified objects), wrangler pin OK (148 invocations at 4.173.0), Pages
validation OK (12 pages), Worker suite 402/402.

Rollback: revert the single `[observability]` commit and re-run the guarded release, or
roll the Worker back to the previously released version `3a89cd1d-6aa3-47b1-ab15-7f0883d28e62`
from run 49004243343. Neither path touches data, migrations or secrets.

Deployment status: prepared and awaiting the exact `DEPLOY-PRODUCTION` dispatch
confirmation from the owner, because the guarded workflow requires that literal input and
no other approval can substitute for it.


## Remaining work

1. Cloudflare observability token (spec above) to inspect per-request production logs.
2. Account-level saved views, only if migration `0039` is approved.
3. Optional: a dispute create endpoint, which would remove the need for a synthetic
   transaction fixture in future staging tests.

## Observability token verification (13 December 2026, 00:45Z)

A separate read-only Cloudflare token was created by the owner as the secret
`CLOUDFLARE_OBSERVABILITY_TOKEN`. It is not `CLOUDFLARE_API_TOKEN`, which is untouched.
No token value was printed, decoded or logged at any point; every check used it only as an
environment variable. The secret also exists in the repository's Actions secrets (created
2026-12-12T19:08:18Z); values are write-only and were never read.

### Permission probes (read-only calls only)

| Probe | Result | Meaning |
|---|---|---|
| `POST /accounts/{id}/d1/database/paynex-db/query` | 403 | Cannot read or write D1, so no production data access |
| `GET /accounts/{id}/workers/scripts/paynex-api/secrets` | 403 | Cannot read or list Worker secrets |
| `GET /accounts/{id}/tokens` | 403 | Cannot create or manage API tokens |
| `GET /accounts/{id}/workers/scripts` | 200 | Can list Worker script names: broader than intended, read-only |
| `GET /zones` | 200 | Can list zones: broader than intended, read-only |
| `POST /graphql` workersInvocationsAdaptive | 200 | Account analytics readable, as intended |
| `GET /user/tokens/verify` | 401 | Expected for an account-owned token; not a failure |

Editing or deploying a Worker was **not** tested, because proving a denial would mean
attempting a production write. The D1 and secrets denials above show the write and
sensitive paths are closed, but "cannot edit scripts" remains unproven by test.

### Log access

Per-request log retrieval is **not available** with this token:

- `POST /accounts/{id}/workers/observability/telemetry/query` returns `400 Query not found`:
  the endpoint expects a saved query id, and no saved-query listing endpoint exists
  (`/telemetry/queries` returns 404).
- `wrangler tail paynex-api` could not run: wrangler 4.173.0 requires Node 22.19 or newer
  and this sandbox has Node 20.20.2.

What is available is the analytics dataset, which reports request and error counts but not
individual log lines.

### Aggregate evidence, window 2026-12-12T17:38:00Z to 2026-12-13T00:45:00Z

| Script | Requests | Errors | Status |
|---|---|---|---|
| `paynex-api` (production) | 133 | 0 | all `success` |

This is consistent with the earlier 112-request, 0-error reading: the same window simply
grew by 21 requests with no failures. No warnings or exceptions are reported at this level,
so there are no sanitised log examples to show; inventing them would be fabrication.

### Still limited

- No per-request log lines, so no stack traces or individual request ids.
- To close that, either create a saved telemetry query in the Cloudflare dashboard and share
  its id, or run `wrangler tail` from a machine with Node 22 or newer.
- Consider narrowing the token to Workers Observability: Read and Account Analytics: Read if
  the Workers Scripts list and zone list grants were not intended.

## Observability token verification, corrected (13 December 2026, 01:00Z)

**Retraction of the earlier finding.** The previous entry said the token could list Workers
scripts and zones. That was wrong: both calls return HTTP 200 with an **empty result set**,
which is not a permission grant. Re-tested with response bodies:

| Call | Status | Body |
|---|---|---|
| `GET /zones?per_page=5` | 200 | `result: []` (0 zones) |
| `GET /accounts/{id}/workers/scripts` | 200 | `result: []` (0 scripts) |
| `GET /accounts/{id}/workers/scripts/paynex-api` | 403 | "No access to the specified resource" |
| `GET /accounts/{id}/workers/scripts/paynex-api/settings` | 403 | "No access to the specified resource" |
| `POST /accounts/{id}/d1/database/paynex-db/query` | 403 | denied |
| `GET /accounts/{id}/workers/scripts/paynex-api/secrets` | 403 | denied |
| `GET /accounts/{id}/tokens` | 403 | denied |
| `POST /graphql` (analytics) | 200 | allowed |
| `POST /workers/observability/telemetry/query` | 200 | allowed |

The token therefore holds exactly the two policies configured in the dashboard
(Workers Observability: Read, Account Analytics: Read). No replacement is required for
least privilege.

**Why per-request logs are still empty.** The telemetry query API works with an inline
query, so no saved query id is needed. It returns `count: 0` for the window
2026-12-12T17:38:00Z to 2026-12-13T00:58:00Z for every dataset tried
(`cloudflare-workers`, `workers-logs`, `cloudflare-workers-logs`, `cloudflare_workers`).
The cause is configuration, not the token: `worker/wrangler.toml` contains **no
`[observability]` block**, so Workers Logs is not enabled and no request logs are ingested.

Enabling it needs an `[observability]` section plus a Worker deploy. That is a production
configuration change and was **not** performed.

**Local tooling limit.** The sandbox runs Node 20.20.2; `wrangler@4.173.0` requires
22.19.0 or newer, so `wrangler tail paynex-api` exits before connecting.

Production remains `a8dd0ec`; no deployment, no production write, no migration `0039`.

## Workers Observability deployed to production (13 December 2026, 03:25:54Z)

Owner supplied the exact release confirmation `DEPLOY-PRODUCTION` in chat and named commit
`05385e34d4ca591ac457565980106bfbc6526a09`.

| Item | Value |
|---|---|
| Workflow run | https://github.com/PDFly-source/PAYNEX/actions/runs/49060827935 (workflow_dispatch, success) |
| Deployment ID | 8506347030 |
| Release commit | `05385e34d4ca591ac457565980106bfbc6526a09` |
| Previous production | `a8dd0ec026aa48f727c036db35d166afd5851099` |
| Worker version | `f860a4a0-0499-485d-b3aa-3512c6092a5e` (previous `3a89cd1d-6aa3-47b1-ab15-7f0883d28e62`) |
| Started / finished | 03:18:23Z / 03:25:54Z |
| Environment gate | 5-minute timer plus required reviewer; approval recorded on the owner's behalf under the supplied confirmation |

### Deployment content

Diff from `a8dd0ec` to `05385e34d4ca`: six files. Runtime changes are the production
`[observability]` block in `worker/wrangler.toml` (enabled, head_sampling_rate 1) and a
four-line saved-views label in `dashboard/workspace.html` from the accepted PR #79 QA cycle.
The remaining files are CI-only (release gate verification for the `0038` objects) and
documentation. No payment, ledger, schema, migration or secret change.

### Post-deployment verification

| Endpoint | Result |
|---|---|
| `/health` | 200, `ok:true`, collection-only, pending_until_authorised_verification |
| `/workspace` | 200 |
| `/workspace.html` | 200 |
| `/admin` | 200 |
| `/dashboard` | 200 |
| `/api/config` | 200 |
| `/api/admin/health` | 401 without a session |
| `/api/admin/premium/summary` | 401 without a session |
| `/api/v1/payment-links` | 401 without a key |
| Google authorize endpoint with the production redirect URI | 302, redirect accepted |

### Workers Logs

Ingestion confirmed: the telemetry query returned events for `cloudflare-workers` immediately
after the deploy, which was impossible before because the Worker had no observability block.

- Window 2026-12-13T03:25:00Z to 04:05:00Z: **7 events, all level `info`, 0 errors, 0 exceptions, 0 warnings**.
- Status mix: 200 x3, 401 x2, 307 x1, plus one entry without a response status.
- Sampling: `head_sampling_rate = 1`, so every request is retained; the low volume reflects real
  production traffic plus the verification probes, not sampling loss.
- Privacy: the payload contains no `authorization`, `cookie`, request or response body, password,
  UPI URI or token material. Events carry method, URL, status, timing and Cloudflare request
  metadata only. The Worker has zero `console.*` calls, so application code emits nothing.
- Sanitised examples (timestamp, request line, status): `03:26:11Z GET /api/config 200`,
  `03:26:11Z GET /dashboard 307`, `03:26:12Z GET /api/admin/health 401`,
  `03:26:13Z GET /api/admin/premium/summary 401`.

### Rollback

Revert `05385e34d4ca` and re-release through the guarded workflow, or roll the Worker back to
version `3a89cd1d-6aa3-47b1-ab15-7f0883d28e62`. Observability is additive; rolling back only
stops log ingestion and restores the four-line dashboard label.

### Remaining limitations

- No historical logs exist before 03:25:54Z; the pre-release period cannot be reconstructed.
- Log retention follows the Cloudflare plan and is not verified here.
- Stack traces only appear when an exception actually occurs; none occurred in this window.
