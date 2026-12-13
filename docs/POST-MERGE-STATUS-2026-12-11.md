> **SUPERSEDED STATUS SNAPSHOT (13 December 2026, 04:40Z):** This 11 December audit is preserved as historical evidence and is not the current production state. Current production is commit `05385e34d4ca591ac457565980106bfbc6526a09`, Worker version `f860a4a0-0499-485d-b3aa-3512c6092a5e`, deployment `8506347030`, workflow run [49060827935](https://github.com/PDFly-source/PAYNEX/actions/runs/49060827935). Workers Observability is enabled and post-deployment ingestion is verified. See [the 12–13 December post-release QA record](POST-RELEASE-QA-2026-12-12.md) for current evidence. The production and staging details below describe the 11 December audit and must not be read as today's deployment state.

---

# PAYNEX post-merge status and release blockers

**Audit date:** 11 December 2026
**Method:** direct inspection of the GitHub API (repo, PRs, workflow runs, environments, protection), the Cloudflare API (Workers, deployments, D1 query API, secret *names* only) and live HTTPS probes, plus a local checkout of `main` with the full test suite run.
**Rule applied:** every line below is VERIFIED (observed directly) or BLOCKED (owner-only). Nothing is inferred from an earlier report.

## 1. Repository and CI

| Item | Value |
| --- | --- |
| `main` | `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (PR #65 squash merge, 2026-12-11T13:21:22Z) |
| Branches | 75, none protected; 74 are stale feature branches |
| Local suite on `main` | `cd worker && npm test` -> 363 tests, 363 pass, 0 fail |
| Migration coverage check | `node scripts/check-migrations.mjs` -> PASS (36 files, highest 0036) |
| Merge-push runs | Worker tests `48791203897`, Pages `48791203883`, staging API `48791203874` — all success |

## 2. Production deployment reality

- Production Worker `paynex-api` runs version `f20ebc20-834b-4230-8b1d-c1501e1815ec`, uploaded **2026-12-11T10:06:47Z** from `7f24c814afcb` (PR #60 merge).
- **Two** unauthorized releases happened under the old commit-message gate, both from `push` on `main`, both successful:
  - run `48759959419` at 10:03:23Z, head `fba46469cc`
  - run `48760007539` at 10:03:40Z, head `7f24c814af` (produced artifact `paynex-production-d1-backup-48760007539`, expires 2027-01-10)
- The owner authorized neither. No rollback is authorized.
- **Code drift:** production is one runtime commit behind `main`. The deployed bundle contains `MAX_REPORTS_PER_REQUEST = 5`; `main` contains `1` (PR #62). No runtime change has landed after `7f24c814` (#61, #63 are docs/tests; #65 is CI only).
- Nothing has been deployed to production since the gate became dispatch-only. The gate itself (`deploy-production.yml`) requires `workflow_dispatch`, `refs/heads/main`, exact `release_confirmation == DEPLOY-PRODUCTION`, `google_oauth_redirect_ready == true` and the `production` environment. Verified in the file and in the job condition; it must never be weakened.

## 3. Production D1 state

- Database `paynex-db` = `f62b795a-eda0-4827-9d5d-37baea1ac212`. 74 tables.
- Migrations `0034`–`0036` were **owner-approved and applied** through Cloudflare's D1 query API as idempotent DDL. Seven objects verified read-only in `sqlite_master`:
  `idx_rate_limits_window_started_at`, `admin_sessions`, `idx_admin_sessions_nonce`, `idx_admin_sessions_active`, `csp_reports`, `idx_csp_reports_received_at`, `idx_csp_reports_directive`.
- **The direct execution left no Wrangler migration ledger and no backup artifact.** There is no `d1_migrations` table in `paynex-db` or in `paynex-v2-staging`, because this project has never used `wrangler d1 migrations apply`. Consequently the approved operation produced no migration-history rows and no `paynex-production-d1-backup-*` artifact.
- **The migration operation did not deploy the Worker.** DDL through the D1 API changes schema only.
- Reapplying is unnecessary and safe to skip: 0034-0036 are written with `IF NOT EXISTS`.
- Staging `paynex-v2-staging` = `dc516ecb-1cf7-4065-82f8-9a76be22ed38`, 80 tables, same seven objects present, applied by `deploy-worker.yml` during the 13:22 staging deploy.

**Schema drift to keep out of production:** `payment_evidence`, `payment_evidence_sources`, `payment_slot_queue`, `evidence_audit_log`, `provider_events`, `schema_migrations` exist only in staging. `provider_events` is DEFERRED by owner scope. The other five are staging residue with no `worker/src` reference.

## 4. Live service state

| Target | Result |
| --- | --- |
| `https://paynex-api.sbn50088.workers.dev/health` | 200 `{"ok":true,"mode":"collection-only"}` |
| `/api/config` | 200, `environment: production`, `google: true`, phases A-C reported |
| `/admin` | 200, HSTS + CSP report-only + `frame-ancestors 'none'` + nosniff + DENY |
| `https://paynex-api-v2-staging.sbn50088.workers.dev/health` | 200 |
| `https://pdfly-source.github.io/PAYNEX/` | 200 |
| `/checkout/abc` | 400 `Invalid checkout link` (expected rejection) |
| Cron triggers (prod and staging) | `* * * * *` and `0 2 1 * *` present; personal sweep last ran 2026-12-11 05:52Z, 12h interval |

Production data (aggregate only): 1 merchant (`OxigenDev`, `upi_account_type=personal`, **`upi_ownership_verified=0`**, active), 2 transactions (both `pending`, no provider), 0 orders, 5 personal collection orders, 12 LocalProof observations, 0 ledger entries, 0 admin sessions, 0 CSP reports.

## 5. Production blockers

1. **`main` is unprotected.** `GET /branches/main/protection` returned 404 "Branch not protected" and `GET /rulesets` returned `[]` at audit time. See the resolution recorded in section 7.
2. **`production` environment protection.** At audit time it had zero protection rules: no required reviewer, no wait timer, no deployment branch policy. Required reviewers cannot be configured workably with a single collaborator, because GitHub forbids self-review; a second trusted account is required. Do not invent one.
3. **Google OAuth registration is unverified.** The production base URL is `https://paynex-api.sbn50088.workers.dev`, so the expected Better Auth callback is `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`. The route exists and answers (`302 -> /api/auth/error?error=state_not_found`), which proves routing but not Google-side registration.
4. **`UPI_PROVIDER_WEBHOOK_SECRET` is not bound** in production or staging (secret names only were listed). The deferred UPI-partner webhook therefore returns 503 before any database access. Do not read or expose any secret value.
5. **`provider_events` is written by six call sites but absent from production** (`worker/src/index.js` 500, 517, 1386, 1405, 1421, 1431). Every site is unreachable today (`PAYTM_ENABLED=false`, webhook 503). Deferred scope: do not add the table; if provider work is ever approved, either add its migration or remove those call sites.
6. **Owner acceptance outstanding:** interactive merchant login/onboarding, OxigenDev UPI ownership verification, LocalProof physical-device evidence, and any real-money test with independent receipt verification.

## 6. Owner-only decisions

- Approve the guarded production release dispatch (exact `DEPLOY-PRODUCTION`, `google_oauth_redirect_ready=true`) to close the code drift and regenerate a pre-change backup artifact.
- Approve any `d1_migrations` ledger backfill (a production D1 write).
- Verify the Google OAuth redirect URI in Google Cloud Console.
- Add a second trusted reviewer if required-reviewer protection is wanted on `production`.
- Approve secret rotation, merchant permission/API-key changes, and any real-money test.

## 7. Release verdict

**PR #65: MERGED.** Pages, staging API and Worker tests for the merge commit: PASS.
**Production schema migrations `0034`–`0036`: APPLIED + VERIFIED**, with no ledger row and no backup artifact, because they were applied directly through the D1 API.
**Production Worker deployment: NOT AUTHORIZED.** Production runs `f20ebc20` from `7f24c814`, which is one runtime commit behind `main`.
**Native Owner Android app: not on `main`;** PR #31 is a draft with merge conflicts.
**LocalProof physical QA: NOT TESTED.** No physical-device evidence exists in this repository.

No production dispatch, deployment, rollback, secret change, merchant permission change, provider activation or real-money test is authorized by this report.
