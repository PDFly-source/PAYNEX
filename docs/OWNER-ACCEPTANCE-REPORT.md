> **Historical record.** This document preserves the state as it was written at the time.
> It is not current status. For current verified status see
> `docs/POST-MERGE-STATUS-2026-12-11.md`.

# PAYNEX owner acceptance report — 11 December 2026

Executed by the agent as QA / security / release auditor. Every check below is either a live HTTP request,
a live read-only D1 query through a GitHub Actions workflow, an executed test suite, or a code review with
file/line evidence. Nothing was deployed, no production row was written, and no secret value appears in this
document or in any file in this repository.

## Baseline

| Item | Value |
| --- | --- |
| Repository | https://github.com/PDFly-source/PAYNEX |
| `main` at audit start (historical baseline) | `f34ce91c15` (PR #49) |
| `main` after PR #50–#52 | `2b0fe9e384` (PR #50 carrying #51 and #52) |
| `main` after PR #54 (current) | `63e2cf6cee347548c37e1d8f556d94e285e65cb8` |
| Production release commit | `3ac39fe5`, run [48608712190](https://github.com/PDFly-source/PAYNEX/actions/runs/48608712190), SUCCESS |
| Production Cloudflare deployment | `b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z` |
| Staging Cloudflare deployment | `df0e0e0b-977d-488b-b9a8-369c733462bc`, created `2026-12-11T04:24:54Z` |
| Production Worker | `https://paynex-api.sbn50088.workers.dev` |
| Staging Worker | `https://paynex-api-v2-staging.sbn50088.workers.dev` |
| Audit date | 2026-12-11 |

Production was **not** redeployed or migrated in this pass, and PR #54 did not change it either: the
guarded production workflow was skipped and the Cloudflare deployment is still `b00bbdef` from
`2026-12-10T17:51:14Z`. The production Worker still serves `3ac39fe5` code, so repository-only changes that
landed after that commit (for example PR #22) are on staging but not yet in production. PR #54 touched only
workflow and documentation files, so it triggered no staging deploy either; staging is still `df0e0e0b`.

### Status legend used in this report

| Status | Meaning |
| --- | --- |
| **PASS** | Executed in this pass and the observed result matched the expectation. |
| **FAIL** | Executed and the result did not match. No product-code FAIL was found; the only FAIL was the first post-merge Android CI attempt, which failed on an upstream registry rate limit and passed on rerun. |
| **BLOCKED** | Cannot be executed by the agent at all: needs the owner's device, the owner's merchant session, a real payment, an explicit authorization, or a merge decision. |
| **NOT TESTED** | In scope, not attempted in this pass, and not blocked by the owner. Treat as unknown, never as passing. |

## 1. Admin secret and authentication

| Test | Result | Evidence |
| --- | --- | --- |
| Secret present in the approved store, correct shape | PASS | `PAYNEX_ADMIN_SECRET` present in the runtime secret store; length 64, `^[0-9a-fA-F]{64}$` matched. Value never read into output, logs, files or chat. |
| Same-origin secret-key login | PASS | `POST /api/admin/key-login` with `Origin: https://paynex-api.sbn50088.workers.dev` → 200 `{"authenticated":true,"auth_method":"secret_key","expires_in":28800}` |
| Session cookie issued | PASS | `Set-Cookie: __Host-paynex_admin_key=…` (HttpOnly, Secure, SameSite=Strict, 8h) captured only into a private temp cookie jar, never printed |
| Cross-origin login blocked | PASS | `Origin: https://evil.example` → 403 `A same-origin request is required.` |
| No session → owner API denied | PASS | `GET /api/admin/overview` without cookie → 401 |
| Forged cookie denied | PASS | `__Host-paynex_admin_key=9999999999.abc.forged` → 401 |
| Forged Better Auth cookie denied | PASS | `better-auth.session_token=deadbeef` on `/api/admin/merchants` → 401 |
| Unknown admin route | PASS | `/api/admin/nope` → 404 `Admin route not found` |
| Login rate limiting | PASS (review) | `worker/src/index.js:37-50`: 5 requests/minute/IP for `admin-key-login`, fails closed with 503 when the limiter is unavailable |
| Session is HMAC-signed and stateless | PASS (review) | `signAdminKeySession` / `verifyAdminKeySession`, `worker/src/index.js:84-98` |

## 2. Owner dashboard and admin views (live, read-only)

`GET /admin.html` → 307 → `/admin` → 200 (77,267 bytes, title `PAYNEX · Admin Control`).

| View / endpoint | Result | Evidence |
| --- | --- | --- |
| `/api/admin/session` | PASS 200 | `{"authenticated":true,"auth_method":"secret_key"}` |
| `/api/admin/overview` | PASS 200 | applications 2 (0 pending), merchants 1 pending / 1 active / 0 suspended, 1 active API key, 0 pending refunds, 2 open reconciliation, 2 open risk flags, 2 transactions |
| `/api/admin/merchants?status=active` | PASS 200 | 1 row: OxigenDev, status `active`, 1 active key, limited access granted |
| `/api/admin/merchants?status=pending` | PASS 200 | 1 row: OxigenDev, status `pending` |
| `/api/admin/merchants?status=suspended` | PASS 200 | 0 rows |
| `/api/admin/merchants?status=bogus` | PASS 400 | `Invalid merchant status` |
| `/api/admin/merchants/<id>/reviews` | PASS 200 | `{"reviews":[]}` |
| `/api/admin/applications` | PASS 200 | 0 pending applications |
| `/api/admin/kyc-documents` | PASS 200 | 0 documents; listing exposes references only, never document bytes |
| `/api/admin/mode-onboarding` | PASS 200 | 2 profiles, identity/business `pending_review`, Mode A/B/C `pending_review` |
| `/api/admin/verification-attempts` | PASS | 400 `A valid transaction_id is required` without the param; 200 with a real transaction id, returning `outcome:pending`, `reason_code:authoritative_provider_status_not_configured` |
| `/api/admin/risk-flags` | PASS 200 | 2 open `payment_confirmation_delayed` (severity medium) |
| `/api/admin/reconciliation` | PASS 200 | 2 open cases, `pending_confirmation_timeout`, amounts 2900 and 100 minor, `transaction_created` true |
| `/api/admin/refunds` | PASS 200 | 0 |
| `/api/admin/audit` | PASS 200 | 17 events, newest first, metadata contains no secrets or customer PII |
| `/api/admin/health` | PASS 200 | `status ok`, environment production, database connected, 2 merchant records, provider `not_enabled`, Google auth on, email auth off |
| `/api/admin/billing/invoices` | PASS 200 | 0 invoices |
| `/api/admin/billing/journal/verify` | PASS 200 | `verified:true`, `complete:true`, 0 entries, zero chain head (billing journal is empty) |
| `/api/admin/commercial-settings` | PASS 200 | settings + safety objects returned |
| Admin navigation panels | PASS | 13 panels present in the served page: overview, merchants, merchant review, applications, verification, gateway, legacy import, refunds, billing, commercial, access, audit, health |
| Merchant portal shortcut (PR #22) | PASS in source / NOT DEPLOYED | `dashboard/admin.html` on `main` contains `Open Merchant Portal`; the production page served from `3ac39fe5` does not, because production has not been redeployed since. Staging received it through run 48614871672. |
| Blank pages / JavaScript console errors | NOT TESTED | No headless browser session was run against the authenticated admin UI in this pass. Static HTML, HTTP status and every backing API were verified instead. |

## 3. Merchant acceptance

| Test | Result | Evidence |
| --- | --- | --- |
| OxigenDev profile and access state | PASS (read-only) | Active record: 1 active API key, limited access granted, UPI id not set; second OxigenDev record is `pending` with 0 keys |
| Admin secret session cannot act as a merchant | PASS | `/api/v1/merchant/checkout-preferences` → 401, `/api/v1/limited/workspace` → 401 with the admin cookie |
| Merchant login, session isolation, onboarding, KYC upload, UPI save, API-key management, storefront, webhooks under a real merchant session | BLOCKED | Requires an interactive merchant login. The agent does not fabricate or replay a merchant session. |
| Payment link create / list / disable under a merchant session | BLOCKED (merchant UI) / PASS (public effect) | Merchant-authenticated link CRUD needs a merchant session; the public effect of a link was verified end-to-end in staging (§4). |
| No merchant-to-merchant data exposure | PASS (review + tests) | Merchant-scoped queries bind the authenticated merchant id; `worker/test/merchant-limited-access.integration.test.js`, `merchant-upi.integration.test.js` and `localproof.test.js` cover scoping |

## 4. Payment checkout acceptance (staging)

Primary evidence: run [48616811876](https://github.com/PDFly-source/PAYNEX/actions/runs/48616811876)
(`Ops - staging personal lane sweep and public checkout e2e`), all steps success, fixtures removed by an
`always()` cleanup step (`fixture_rows: 0`). Production negative-path probes are listed separately.

| Test | Result | Evidence |
| --- | --- | --- |
| Valid link read | PASS | 200 `available:true`, `uses_remaining:3`, `bank_verified:false` |
| Unknown token | PASS | 404 `link_not_found` |
| Malformed token (too short) | PASS | 404 `Unknown public checkout route` |
| Disabled link | PASS | 410 `link_disabled` |
| Expired link | PASS | 410 `link_expired` |
| Exhausted link | PASS | uses 2 and 3 → 201; 4th attempt → 410 `link_exhausted` |
| Caller amount tampering | PASS | POST with `base_amount_minor:1, payable_amount_minor:1, amount_minor:1` → 201 with server-fixed `base_amount_minor 25000`, `offset_paise 1`, `payable_amount_minor 25001` |
| Server-calculated payable amount | PASS | 25001 = 25000 + unique paise offset, stable per order |
| UPI intent amount and payee | PASS | `upi://pay?pa=fixture%40upi&pn=Fixture+Sweep&am=250.01&cu=INR&tr=PC…` |
| Pending payment status | PASS | status endpoint 200, `status:pending`, label `Waiting for payment` |
| Public data leakage | PASS | public order view exposes reference, status, amounts, note, expiry, UPI intent only; no merchant id, customer reference, observation id or key material |
| Public user cannot confirm payment | PASS | no public route confirms; `confirmed` requires owner attestation (`worker/src/personal-checkout.js`, `personal-lane.js`) |
| `bank_verified` stays false | PASS | false in link, order-create and status responses; `sweep` and `localproof` responses likewise |
| Duplicate requests / idempotency | PASS (design) | Each public POST reserves a link use atomically (`uses<max_uses` guard) and creates one order; no public idempotency key is offered. Merchant API idempotency is covered by `worker/test/idempotency.test.js`. |
| Phase C locked | PASS | `GET /api/config` → Phase A active, Phase B active, Phase C `locked`, `enabled:false`, `trusted_live_bank_feed:false`, `authorised_provider_adapter:false` |
| Production negative probes | PASS | `GET /checkout/invalid-token` → 400; `/api/v1/personal/public/checkout/<unknown>` → 404 `link_not_found`; POST with an override amount on an unknown token → 404 |
| Real payer transfer → `observed_paid` → `confirmed` | BLOCKED (owner) | Requires a genuine payment into the merchant's own UPI account and the owner's attestation |

## 5. Ledger, orders and reconciliation (production, read-only)

Evidence: run [48710942740](https://github.com/PDFly-source/PAYNEX/actions/runs/48710942740), SUCCESS, every
statement a `SELECT`. (An earlier run 48710806260 failed only because one audit query referenced a column the
`orders` table does not have; the workflow query was corrected and re-run.)

| Check | Result | Value |
| --- | --- | --- |
| Row counts | PASS | merchants 2, transactions 2, orders 0, payment_attempts 0, ledger_journals 0, ledger_entries 0, attestations 0, reconciliation_cases 2, refunds 0, idempotency_keys 0, audit_logs 17 |
| Journals where debits ≠ credits | PASS | 0 |
| Journals whose entries ≠ `total_minor` | PASS | 0 |
| Orphan ledger entries | PASS | 0 |
| Verified transactions without a journal | PASS | 0 |
| Duplicate provider references per merchant | PASS | 0 |
| Transaction verification sources | PASS | 2 transactions, both `status:pending`, `verification_source:unverified` |
| Reconciliation state | PASS | 2 open cases, `pending_confirmation_timeout`, `transaction_created:true` |
| Refunds | PASS | 0 |
| Custody / pooled / escrow / payout tables | PASS | none exist in production schema |
| Orders awaiting payment | PASS | 0 |

Interpretation: the ledger is empty because no payment has ever been verified; the invariants that must hold
once postings begin (balance, `total_minor` match, no orphans, no verified transaction without a journal) all
return 0 violations now, and the immutability triggers exist (`worker/migrations/0020_v2_double_entry_ledger.sql`).

## 6. Personal sweep / cron

| Test | Result | Evidence |
| --- | --- | --- |
| Production cron liveness | PASS | run 48614356989: 1 sweep run, `started_at 2026-12-10 17:51:26`, `completed 17:51:28`, both sweep tables present |
| Staging scheduled execution | PASS | run 48616811876: due fixture lane swept by the minute cron, `expired_orders=1`, `reminders_created=1` |
| Expired pending order handling | PASS | staging: expired order → `expired`, active order untouched |
| Reminder creation | PASS | one `pending_orders` reminder with `dedupe_key fixture-sweep-merchant:pending_orders:2026-12-10` |
| Reminder deduplication | PASS | second forced sweep same UTC day: `runs=2`, `SUM(reminders_created)=1`, 1 reminder row, 0 duplicate keys |
| Repeated execution / retry safety | PASS | isolated run: forced failure recorded `status=failed`, `last_sweep_at` unchanged, scheduler returns `ran=0` during the 15-minute backoff |
| Sweep never confirms a payment | PASS | code + isolated run: `transactions` 2 → 2, confirmed orders unchanged, only `expired` and reminder writes |
| Sweep never sets `bank_verified:true` | PASS | production: 0 sweep audit rows claiming verification; every summary returns `bank_verified:false` |
| Fixture cleanup | PASS | staging cleanup step reported `fixture_rows: 0` |

## 7. LocalProof Android

| Test | Result | Evidence |
| --- | --- | --- |
| Artifact exists and is retrievable | PASS | artifact `16435587403`, `paynex-localproof-debug-apk`, zip 2,591,612 bytes, created 2026-12-10T17:51:01Z, not expired (expires 2026-12-24) |
| Checksum matches the reported value | PASS | `app-debug.apk` 2,686,041 bytes, SHA-256 `2d02afb2bdfce6d0ec9dfd0d122a7fc84a1d8a489ae4eb351aed2f0caf43fce8` (recomputed in this pass, identical) |
| APK structure | PASS | 125 entries, `AndroidManifest.xml` present, `classes*.dex` present |
| Parser version | PASS | `LocalProofNotificationListener.kt:57` sends `parser_version "android-0.3.1"` |
| Unit tests and debug build | PASS | CI run 48615588342: `android-debug-apk` job success running `:app:testDebugUnitTest :app:assembleDebug`; local unit tests `NotificationParserTest.kt`, `ObservationIdentityTest.kt` |
| Signature validation | PASS (review) | ECDSA P-256 over `timestamp.nonce.raw_request_body`, `worker/src/localproof.js:30-48` |
| Timestamp skew | PASS (review + tests) | ±5 min window, stale requests rejected before device lookup (`localproof.test.js`) |
| Nonce replay | PASS (review + tests) | nonce hash stored with 600s expiry, replay/duplicate → 409 |
| Device revocation | PASS (review + tests) | insert selects only `status='active'` devices; revoked device → 401 without a write |
| Duplicate event handling | PASS | `UNIQUE(device_id,event_uuid)`, duplicate → 409 |
| Strict field allowlist | PASS | only `event_uuid, source_package, parser_version, amount_minor, currency, observed_at, utr, direction`; any other key → 400 "notification text is prohibited" |
| Notification content not uploaded | PASS | raw text never stored; UTR only as `utr_hash`; responses carry `notification_content_uploaded:false`; observation is minimised at the listener |
| Observation never confirms payment | PASS | matcher can only set `observed_paid`; no `UPDATE payment_attempts|orders|transactions` or ledger write is reachable from the observation path (asserted in `localproof.test.js:82`) |
| Physical-device run on the current APK | BLOCKED (owner) | Needs the owner's device; checklist in `docs/OWNER-ACCEPTANCE-REMAINING.md` |

## 8. Security audit findings

| ID | Severity | Finding | Evidence / recommendation |
| --- | --- | --- | --- |
| F1 | Medium | Four workflows have no explicit `permissions:` block, so they inherit the repository default `GITHUB_TOKEN` permissions: `deploy-staging.yml`, `deploy-v2-staging.yml`, `deploy-worker.yml`, `worker-tests.yml`. | Add `permissions: contents: read` to each, matching `deploy-production.yml` and the ops workflows. Not changed in this pass because it needs an approved PR. |
| F2 | Low | No `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options` or `Permissions-Policy` on HTML responses (0 of 4 present on `/admin`). | The admin page is heavily inline-styled/scripted, so a CSP needs `style-src`/`script-src` tuning; add a `_headers` file for the dashboard assets. |
| F3 | Low | Admin secret-key session is a stateless HMAC bearer cookie with an 8-hour lifetime and no server-side revocation list. | Acceptable for a single owner, but a leaked cookie cannot be invalidated before expiry except by rotating `ADMIN_ACCESS_KEY`. Shortening the TTL or adding a nonce table would close this. |
| F4 | Info | `deploy-worker.yml` deploys **staging** on every push to `main` that touches `worker/**` or `dashboard/**`. | Intentional and clearly labelled; no production path. Documented so nobody mistakes it for a production deploy. |
| F5 | Info | Production dashboard is older than `main` (missing the PR #22 shortcut) until the next authorized release. | Expected; verify after the next `DEPLOY-PRODUCTION`. |
| F6 | Info | `admin-key-login` writes a rate-limit row per attempt; a flood could grow `rate_limits`. | Bounded by the 60s window per IP hash; acceptable. |
| F7 | PASS | No secret material in the repository. | The only 64-hex literals in `worker/src` are the zero chain-head constant; docs contain SHA-256 digests and zero chain heads only. No `ADMIN_ACCESS_KEY` value is stored anywhere in the tree. |
| F8 | PASS | CORS is allowlist-based. | `corsOrigin()` returns the configured origin only when it matches `CORS_ORIGIN`, otherwise the literal `null`; verified live with a foreign `Origin`. |
| F9 | PASS | Error responses are generic and non-leaking. | 401/403/404 bodies carry no stack traces, SQL, ids or secrets. |
| F10 | PASS | Audit metadata is redacted. | 17 audit events inspected: no secrets, no customer PII, references only. |

## 9. Regression runs

| Suite | Result | Evidence |
| --- | --- | --- |
| Worker tests | PASS 234/234 | `npm test` in `worker/`, 0 fail |
| LocalProof worker tests | PASS 10/10 | `node --test test/localproof.test.js` |
| Worker syntax checks | PASS | `node --check` on index/auth/localproof/personal-sweep/personal-checkout |
| Dashboard page validation | PASS | `node scripts/validate-pages.mjs`, 5 pages |
| Migration idempotency | PASS | local D1: `0031`, `0033`, `0033` re-applied, exit 0 each |
| Main CI after PR #54 merge | PASS (after rerun) | run 48723822157 on `63e2cf6cee`: Worker test job PASS; Android job FAILED on attempt 1 with Maven Central HTTP 429 and PASSED on attempt 2. Upstream registry rate limit, not a code failure. |
| Pages build after PR #54 merge | PASS | run 48723822112 |
| Guarded production deploy after PR #54 merge | SKIPPED (expected) | run 48723822158: no `DEPLOY-PRODUCTION` authorization present |
| Audit-workflow SQL guard | PASS | both `q()` guards extracted from the PR head and executed against 15 statements each; 15/15 expected outcomes, identical in both workflows |
| Main CI after last merge (pre-#54) | PASS | run 48615588342: worker-tests and android-debug-apk success |
| Defects found in product code | none | The only failure in this pass was a bad column name in the agent's own audit query, fixed in the ops workflow |

## 10. Production vs staging distinction

- Production (`paynex-db`, `paynex-api`): read-only SELECTs and unauthenticated GET probes only.
- Staging (`paynex-v2-staging`, `paynex-api-v2-staging`): the only place fixtures were written; every fixture
  row was deleted and the deletion was proven (`fixture_rows: 0`).
- No deployment, migration, credential change, refund, UPI setting or payment confirmation was performed.

## 11. Verdict

Automated and safely delegable owner acceptance work is **complete**. Overall owner acceptance is
**INCOMPLETE**, not PASS, and this report does not claim otherwise.

| Bucket | Count | Items |
| --- | --- | --- |
| PASS | all automated sections | Admin auth, read-only admin views, staging checkout behaviour, production ledger/reconciliation reads, sweep/cron, LocalProof worker boundary, secret hygiene, CORS, regression suites, PR #54 guard |
| FAIL | 0 product-code failures | One transient CI failure (Android, Maven 429) that passed on rerun |
| BLOCKED (owner) | 5 | Real low-value payment with independent receipt verification; physical-device LocalProof run on the current APK; interactive merchant-session journeys; credential rotation approval; open-PR and ₹2.02 bookkeeping decisions |
| NOT TESTED | see remaining list | Any journey that requires a live merchant session, and the post-release production dashboard checks that only apply after the next authorized release |

Owner-only detail and the exact checklists live in `docs/OWNER-ACCEPTANCE-REMAINING.md`.
