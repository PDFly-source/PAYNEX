> **Historical record.** This document preserves the state as it was written at the time.
> It is not current status. For current verified status see
> `docs/POST-MERGE-STATUS-2026-12-11.md`.

# PAYNEX post-production release verification — 10 December 2026

Scope: operational verification after the guarded production release of commit
`3ac39fe51d589cbb09c23815a622ef4527079995` (PR #47, workflow run
[48608712190](https://github.com/PDFly-source/PAYNEX/actions/runs/48608712190), conclusion SUCCESS).
No new production release was authorized or performed during this verification.

## 1. Repository baseline after this pass

| Item | Value |
| --- | --- |
| Production release commit | `3ac39fe51d589cbb09c23815a622ef4527079995` |
| Merged after that | PR #46 (LocalProof parser hardening), PR #22 (admin merchant portal links) |
| This document's branch | `docs/post-release-verification-20261210` |
| Production Worker | `https://paynex-api.sbn50088.workers.dev` (`/health` → `{"ok":true,...}`) |

## 2. Worker regression evidence

Local execution in this verification pass, `worker/` directory:

- `npm install --no-audit --no-fund` → 104 packages, success.
- `npm test` (`node --test`) → **234 tests, 234 pass, 0 fail**.
- `node --check` on `src/index.js`, `src/auth.js`, `src/localproof.js`, `src/personal-sweep.js`,
  `src/personal-checkout.js` → all OK.
- `node scripts/validate-pages.mjs` → 5 pages validated, inline JS syntax, responsive metadata and
  navigation checks passed.
- Local D1 apply of `0031_personal_collection_lane.sql` then `0033_personal_sweep.sql`, then `0033`
  again → all three runs exit 0 (migration 0033 is idempotent on re-apply).

CI on the release commit: run 48608699839 (worker tests) success; run 48608712190 (production release,
35/35 steps) success.

## 3. Production sweep automation — live read-only evidence

Executed by the new read-only ops workflow `.github/workflows/ops-d1-readonly-verification.yml`
(run [48614356989](https://github.com/PDFly-source/PAYNEX/actions/runs/48614356989)). Every statement is a
`SELECT`; no production row was inserted, updated or deleted.

Production (`paynex-db`):

| Check | Result |
| --- | --- |
| `personal_sweep_runs` total rows | 1 |
| Latest run | `5bbd6b63-...`, trigger `schedule`, `started_at 2026-12-10 17:51:26`, `finished_at 17:51:28`, status `completed` |
| Runs inside the last 60 minutes | 1 |
| Sweep tables present | 2 of 2 |
| Duplicate reminder `dedupe_key` groups | 0 |
| Overdue `pending` personal orders left unexpired | 0 |
| Sweep audit rows claiming `bank_verified:true` | 0 |
| Personal order states | cancelled 1, confirmed 1, expired 3 |

Interpretation: the Worker's `scheduled()` handler fires every minute (cron `* * * * *`) and calls
`runPersonalSweep`. A lane is only swept when its interval is due (`sweep_interval_hours`, default 24h),
so a single scheduled run immediately after the release (17:51:26, seconds after the health check at
17:51:15) is the correct signature, not a missing cron. The run recorded `status=completed` and both
sweep tables exist.

Staging (`paynex-v2-staging`): both sweep tables exist, `personal_sweep_runs` is empty, and there is no
enabled personal lane, so no staging sweep can execute until a legitimate staging profile exists. No
staging rows were created.

## 4. Sweep functional verification (isolated, real code path)

Because no staging lane exists, the production sweep code was executed against an isolated copy of the
production backup (see §7) using a D1 shim over local SQLite. The real `sweepMerchant` and
`runPersonalSweep` functions from `worker/src/personal-sweep.js` were invoked; production data was never
touched.

Controlled test data: one test merchant, one enabled lane (`sweep_interval_hours=24`), one pending order
already past `expires_at`, one active pending order, one unmatched `credit` observation.

| Scenario | Observed result |
| --- | --- |
| Scheduled run | `expired_orders=1`, `pending_orders=1`, `unmatched_credits=1`, `reminders_created=2`, run row `completed`, `last_sweep_at` set, one `personal_collection.sweep_completed` audit row |
| Stale order handling | expired order → `expired`; active order untouched → `pending` |
| Same-day manual re-run | `reminders_created=0`; reminder total unchanged at 2; duplicate `dedupe_key` groups 0 |
| Forced failure (reminder insert throws) | run row `status=failed` with the error recorded, `last_sweep_at` unchanged, scheduler returns `ran=0` during the 15-minute failure backoff |
| Money safety | `transactions` 2 → 2, confirmed orders 1 → 1, `bank_verified=false` in every summary, no sweep audit row claiming verification, no overdue pending order left |

## 5. Public route and configuration security (live, read-only)

| Request | Result |
| --- | --- |
| `GET /health` | 200 `{"ok":true,...}` |
| `GET /api/config` | 200, only `auth`, `capabilities`, `environment`; no secret/token/private fields; phases A active, B active, C `locked` |
| `GET /api/auth/ok` | 200 `{"ok":true}` |
| `GET /api/v1/personal/public/checkout/<unknown>` | 404 `link_not_found`, `bank_verified:false` |
| `GET /api/v1/personal/public/checkout/short` | 404 unknown route (token shape rejected) |
| `POST /api/v1/personal/public/checkout/<unknown>/orders` with `base_amount_minor:1` | 404 `link_not_found`; caller-supplied amount is not accepted |
| `GET /api/v1/personal/public/orders/<unknown>` | 404 `Order not found` |
| `GET /checkout/invalid-token` | 400 `Invalid checkout link` |
| `GET /admin.html`, `GET /v2-payments.html`, `GET /dashboard/` | 307 auth gate / 200 for the public dashboard shell |

Not performed here: creating a real payment link, opening a live link with a real payer, and confirming an
order. Those require the owner's authenticated session and would touch live collection data, so they remain
owner-executed acceptance tests (see §8).

## 6. LocalProof and Android

- PR #46 merged (squash) after green CI on head `0c6113d2`: `worker-tests` pass, `android-debug-apk` pass
  including `:app:testDebugUnitTest` and `:app:assembleDebug`.
- Debug APK artifact from main CI (artifact `16435587403`, job `android-debug-apk`):
  `app-debug.apk`, 2,686,041 bytes, SHA-256 `2d02afb2bdfce6d0ec9dfd0d122a7fc84a1d8a489ae4eb351aed2f0caf43fce8`.
- Server-side observation security in `worker/src/localproof.js`: ECDSA P-256 signature over
  `timestamp.nonce.raw_request_body`, 5-minute clock skew, nonce replay store, strict allowlist of accepted
  fields (`event_uuid`, `source_package`, `parser_version`, `amount_minor`, `currency`, `observed_at`,
  `utr`, `direction`), explicit rejection when any other key is present ("notification text is prohibited"),
  UTR stored only as `utr_hash`, device revocation checked inside the insert batch, duplicate `event_uuid`
  returns 409, and responses state `notification_content_uploaded:false`.
- Observation is never confirmation: the matcher can only move an order to `observed_paid`; `confirmed`
  requires owner attestation, and every response keeps `bank_verified:false`.
- Device-level behaviour (notification access, battery-restriction removal, offline queue retry) remains
  user-confirmed physical-device evidence from the earlier pass; it is not CI-instrumented.

## 7. Backup and recovery rehearsal

- Release backup artifact `paynex-production-d1-backup-48608712190` (id `16434422065`, 19,533 bytes zip)
  contains `paynex-db-before-release.sql`: 91,144 bytes, SHA-256
  `3934b10aa2525cbb1e39054eef84946a3f8bc31e7adb185067313fd4b38827e7`, 67 `CREATE TABLE` statements and
  128 `INSERT` statements.
- Isolated rehearsal (local SQLite, no production access): restore dump → `PRAGMA integrity_check` = ok,
  `PRAGMA foreign_key_check` = 0 violations, 67 tables, 2 merchants, 2 transactions, 2 auth users.
- Forward migration rehearsal: applying `0032` then `0033` took the restored copy from 67 to 71 tables,
  created both sweep tables and their indexes, preserved every row, and re-applying `0033` was a no-op.
- No production restore was attempted. Procedure and commands: `docs/RESTORE-RUNBOOK.md`.

## 8. Open PR triage

| PR | Decision in this pass |
| --- | --- |
| #46 | Merged (green CI, LocalProof hardening + docs) |
| #22 | Merged (one file, admin navigation links, clean) |
| #43 | Left open. Now conflicts with `main` because #46 and this pass both edit the same handover sections; its content is superseded by this document. Owner may close it. |
| #39 | Left open. Conflicts (`dirty`) and is superseded by #43 plus this document. Its audit content is preserved here. |
| #31 | Left open as draft. Adds a separate `android/ownerApp` module and workflow; conflicts with `main` since 1 Dec and needs an owner decision on whether the native owner app is still in scope. |
| #16, #15 | Left open as drafts, based on a 140-commit branch behind the already-merged V2 foundation. Content is superseded by migrations `0018`–`0021` on `main`; do not merge. |

## 9. Remaining work (requires owner action or external dependency)

1. Owner-authenticated dashboard acceptance: login/session persistence, merchant management, payment links,
   orders, LocalProof devices, reconciliation, refund queue, analytics/audit, billing controls.
2. Real end-to-end public checkout with a live link and owner verification of the observed payment.
3. Merchant login isolation, KYC/KYB, UPI ownership, API keys, storefront, webhooks, ledger and billing
   journeys under a real merchant account.
4. Physical-device re-run of LocalProof against the post-release production Worker with the merged parser
   (`parser_version android-0.3.1`), including device revocation.
5. A legitimate staging personal lane (owner-created) so scheduled sweep execution can be observed in
   staging rather than only in the isolated rehearsal.
6. Credential rotation, native owner app decision (PR #31), and the historical ₹2.02 bookkeeping question.
7. Automatic bank verification remains unavailable by design: no trusted live bank feed and no authorized
   provider adapter is registered (`PROVIDER_ADAPTERS` is empty; Phase C is hard-locked).


## 10. Live staging sweep and public checkout execution — 10 December 2026

Run [48616811876](https://github.com/PDFly-source/PAYNEX/actions/runs/48616811876) (`Ops - staging personal lane sweep and public checkout e2e`) executed every step successfully. It writes only to staging D1 (`paynex-v2-staging`), uses deterministic `fixture-` ids, and deletes every fixture row in an `always()` cleanup step; the final check reported `fixture_rows: 0`.

### 10.1 Scheduled sweep actually executes (staging cron)

Controlled lane: one enabled profile with `sweep_interval_hours=1`, `last_sweep_at` two hours in the past, one pending order already past `expires_at`, one active pending order.

| Stage | Evidence |
| --- | --- |
| Before the cron | `personal_sweep_runs` = 0 for the lane; both orders `pending` |
| After the minute cron | run row `status=completed`, `expired_orders=1`, `reminders_created=1`; order states `expired` 1 / `pending` 1; reminder `pending_orders` with `dedupe_key = fixture-sweep-merchant:pending_orders:2026-12-10`; `last_sweep_at = 2026-12-10 18:30:50`; 1 `personal_collection.sweep_completed` audit row |

### 10.2 Reminder deduplication (second live sweep, same UTC day)

The lane's `last_sweep_at` was backdated to make it due again, then the cron swept it a second time:
`runs = 2`, `SUM(reminders_created) = 1`, reminder rows still `1`, duplicate `dedupe_key` groups `0`.

### 10.3 Public checkout end-to-end (unauthenticated, staging Worker)

| Request | Result |
| --- | --- |
| `GET /api/v1/personal/public/checkout/<live token>` | 200, `available:true`, `uses_remaining:3`, `bank_verified:false` |
| `POST .../orders` with `{"base_amount_minor":1,"payable_amount_minor":1,"amount_minor":1}` | 201, server-fixed `base_amount_minor 25000`, `offset_paise 1`, `payable_amount_minor 25001`; caller amounts ignored; UPI intent `am=250.01`; `public_token` + `status_url` returned; `bank_verified:false` |
| `GET /api/v1/personal/public/orders/<public token>` | 200, `status:pending`, label "Waiting for payment", `bank_verified:false`, no merchant id, no customer reference, no observation ids |
| Disabled link | 410 `link_disabled` |
| Expired link | 410 `link_expired` |
| Unknown token | 404 `link_not_found` |
| Uses 2 and 3, then a 4th attempt on `max_uses=3` | 201, 201, then 410 `link_exhausted` |

### 10.4 What this still does not prove

The payer did not actually transfer money, so `observed_paid` and `confirmed` transitions were not
exercised end-to-end. Those need a real payment into the merchant's own UPI account plus the owner's
attestation, and the staging fixture lane was removed afterwards.
