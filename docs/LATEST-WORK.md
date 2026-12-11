# PAYNEX latest work

## Current verified status — 11 December 2026 (authoritative)

This block was verified by direct inspection of GitHub, Cloudflare and both D1 databases on
11 December 2026. Where any other section of this document contradicts it, this block wins;
older sections are retained as history only.

- **PR #65: MERGED** at `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (13:21:22 UTC). Merge-push runs: Worker tests `48791203897`, Pages `48791203883`, staging API `48791203874`, all successful.
- **Two unauthorized production releases** happened on 11 December under the old commit-message gate, not one: run `48759959419` (push, `main`, `fba46469cc`, success) and run `48760007539` (push, `main`, `7f24c814af`, success). The owner authorized neither, and no rollback is authorized.
- **The production Worker was not deployed by any approved release.** It runs version `f20ebc20-834b-4230-8b1d-c1501e1815ec`, uploaded 2026-12-11T10:06:47Z from `7f24c814af`. That is one runtime commit behind `main`: the deployed bundle carries `MAX_REPORTS_PER_REQUEST = 5` while `main` carries `1` (PR #62). Nothing has been deployed to production since the gate was fixed in PR #65.
- **Production migrations `0034`–`0036`: APPLIED and VERIFIED.** The owner approved them. They were applied to `paynex-db` through Cloudflare's D1 query API as idempotent DDL, **not** through a GitHub Actions release run. All seven expected objects exist and were re-verified read-only: `idx_rate_limits_window_started_at`, `admin_sessions`, `idx_admin_sessions_nonce`, `idx_admin_sessions_active`, `csp_reports`, `idx_csp_reports_received_at`, `idx_csp_reports_directive`.
- **That direct execution created no migration ledger and no backup artifact.** Neither `paynex-db` nor `paynex-v2-staging` has a `d1_migrations` table, because this project has never used `wrangler d1 migrations apply`. The approved direct D1 operation therefore produced no Wrangler migration-history rows and no `paynex-production-d1-backup-*` artifact. The only pre-change export that exists is artifact `paynex-production-d1-backup-48760007539` from the unauthorized run.
- **The migration operation did not deploy the Worker.** Applying DDL through the D1 API changes schema only.
- **Staging** (`paynex-api-v2-staging`, D1 `paynex-v2-staging`) is at `main` `117f255` and also carries all seven objects. Staging has 80 tables against production's 74; the difference is `payment_evidence`, `payment_evidence_sources`, `payment_slot_queue`, `evidence_audit_log`, `provider_events` and `schema_migrations`, which are staging-only.
- `provider_events` — **DEFERRED; not required for the current PAYNEX product scope.** No `0037` migration, no provider table, adapter, webhook or activation, and `PAYTM_ENABLED` stays `false`.
- Production is **NOT AUTHORIZED FOR DEPLOYMENT**. The dispatch gate is exact and dispatch-only, but the `production` environment has no required reviewer, `main` carries no branch protection or ruleset, and Google OAuth callback registration cannot be proven from outside Google Cloud Console. `UPI_PROVIDER_WEBHOOK_SECRET` is not bound in either environment, so the deferred UPI-partner webhook fails closed with 503.
- Applying `0034`–`0036` is **not** deployment authorization. A production Worker release needs a fresh, exact `DEPLOY-PRODUCTION` dispatch approval, and rollback, secret rotation, merchant permission/API-key changes and any real-money test each need their own separate approval.

Canonical long-form log: `docs/PAYNEX-LATEST-WORK.md`. This file records the newest pass.

> **SHA convention.** `63e2cf6cee` is the last commit that changed code, workflows or dependencies (PR #54).
> The documentation reconciliation that carries this file is docs-only commit `64b9c93`; further docs-only
> commits change the branch SHA but not the deployed or code state. Quote `63e2cf6cee` for code state and the
> newest `docs:` commit for documentation state.

## 11 December 2026 — staging completion: migrations, F3 authenticated verification, CSP collector

Code state `4f4c63bed9` (PR #58). Staging serves it as deployment `7f4b0847-b905-439f-b190-a02c709aba48` (created `2026-12-11T07:10:39Z`,
run 48734055101). Production is untouched: `b00bbdef`, release commit `3ac39fe5`.

**Staging migrations 0034/0035 — PASS.** Staging D1 contains `admin_sessions` (9 columns),
`idx_rate_limits_window_started_at` and `personal_sweep_runs`. `csp_reports` (0036) is absent by design.

**F3 admin sessions — PASS, 24/24 authenticated checks** against staging with the secret read from the
runtime store (never printed, never written to a file): login, cookie shape (`__Host-`, HttpOnly, Secure,
SameSite=Strict, Max-Age, 3-part signed payload), session identity, listing with `current_session_tracked`,
second-browser login, single revocation, revoked cookie rejected, caller still valid, pre-migration cookie
(signed but no row) rejected, expired cookie rejected, forged signature rejected, forged nonce rejected,
cross-origin login and cross-origin revoke-all rejected, `revoke-all?keep_current=1` revoking others while
keeping the caller, logout revocation, logged-out cookie rejected. Read-only staging D1 confirms 5 session
rows, 3 revoked with reasons `admin_revoked`/`logout`/`revoked_all`, one `admin.sessions.revoked_all` audit
row, and `nonce_hash` stored at 64 hex characters with no raw nonce. **Session expiry is verified at the
signature layer only; the 8-hour row expiry is NOT TESTED.**

**Migration workflow correction — PR #59.** `deploy-worker.yml` had never applied 0033, 0034 or 0035; the PR
adds them in order, adds `scripts/check-migrations.mjs` with explicit rules, and runs that check in
`worker-tests.yml` and at the start of the staging deploy. The check fails on the pre-fix workflow with
exactly those three migrations and passes after the fix.

**CSP report collector — PR #60** (stacked on #59). `POST /api/csp-report`, report-only, 8 KiB bound,
60/minute per hashed address, allowlisted fields only (paths without query strings, origins, directive
vocabulary, sample hash), 14-day retention, 13 unit tests, worker suite 262/262. **Not deployed, so there is
no live staging collection evidence yet**, and enforcement is unchanged.

**PR #53 reconciliation.** Its four unique documents are preserved in `docs/` with a reconciliation section
each: `PR-REVIEW-20261211.md`, `PROD-STAGING-DIFFERENCE-AND-RELEASE-PLAN.md`,
`SECURITY-REMEDIATION-PROPOSAL.md`, `OWNER-ACTION-CHECKLIST.md`. PR #53 itself stays open and unmerged.

## 11 December 2026 — PR #54 merged (read-only audit guard)

`main` moved from `2b0fe9e384` to **`63e2cf6cee`** by squashing PR #54 (head `0e3879d80f`) on 11 December
2026. The PR changed five files: the two operational audit workflows, `docs/OPS-READONLY-AUDIT.md` (new) and
SHA corrections in `docs/HANDOVER.md` and this file. No product code, migration or dashboard asset changed.

Verified before merge: mergeable clean; both audit workflows carry the identical `q()` guard (SELECT-only,
no `;`, no mutation keyword) and `npx wrangler@4.173.0`; the guard was executed against 15 statements per
workflow (SELECT and nested SELECT allowed; `;`, `SELECT 1; DROP`, `WITH … DELETE`, `WITH … SELECT`,
`UPDATE`, `DELETE`, `INSERT`, `PRAGMA`, `DROP`, `ATTACH`, comment-prefixed and mutation-word cases refused);
`wrangler@4.173.0` resolves on npm; CI green on the PR head.

Verified after merge: `main` = `63e2cf6cee`; run 48723822157 Worker tests PASS and Android PASS (attempt 2,
after a Maven 429 on attempt 1); run 48723822112 Pages PASS; run 48723822158 guarded production deploy
SKIPPED. Production is still deployment `b00bbdef` (created `2026-12-10T17:51:14Z`, release commit
`3ac39fe5`). Staging is still deployment `df0e0e0b` (created `2026-12-11T04:24:54Z`): the merge triggered no
staging deploy because it touched no `worker/**` or `dashboard/**` path.

PR #53 remains open and unmerged. Three documents requested for reconciliation
(`OWNER-ACTION-CHECKLIST.md`, `SECURITY-REMEDIATION-PROPOSAL.md`, `PROD-STAGING-DIFFERENCE-AND-RELEASE-PLAN.md`)
exist only inside that PR, so they are BLOCKED until it is merged or their content is re-authored.

Canonical record: `docs/PAYNEX-LATEST-WORK.md`.

## 11 December 2026 — owner acceptance execution

Baseline `main` `2b0fe9e384` after the approved merge of PRs #51, #52 and #50; production release `3ac39fe5` (run 48608712190) untouched and still serving traffic.

Verified in this pass:
- Admin secret-key login works through the supported same-origin flow; cross-origin, missing-cookie and
  forged-cookie attempts are rejected (403/401/401).
- 14 admin read-only endpoints respond correctly; dashboard `/admin` loads (200, 77,267 bytes, 13 panels);
  overview shows 2 applications, 1 pending and 1 active merchant, 1 active API key, 2 open reconciliation
  cases, 2 open risk flags, 2 transactions.
- Production ledger audit (run 48710942740, SELECT-only): 0 unbalanced journals, 0 journal/entry total
  mismatch, 0 orphan entries, 0 verified transactions without a journal, 0 duplicate provider references,
  0 custody/pooled/escrow tables.
- Staging sweep and public checkout e2e (run 48616811876): live cron sweep with `expired_orders=1` and one
  reminder, dedupe proven across two sweeps, server-fixed payable amount 25001 with caller amounts ignored,
  410 for disabled/expired/exhausted links, 404 for unknown tokens, fixtures cleaned.
- LocalProof APK artifact `16435587403` re-downloaded; SHA-256 matches `2d02afb2…3fce8`; parser
  `android-0.3.1`; unit tests and debug build green; server-side signature, skew, nonce, revocation,
  allowlist and no-text-upload rules confirmed in code and tests.

Findings: no product defect. One medium GitHub Actions hardening item (four workflows lack explicit
`permissions:`) and one low hardening item (no CSP/HSTS/X-Frame-Options on dashboard HTML). Both need an
approved PR; neither was applied.

Outstanding: real payment with independent receipt verification, physical-device LocalProof run,
interactive merchant-session journeys, credential rotation approval, open-PR and ₹2.02 decisions.
See `docs/OWNER-ACCEPTANCE-REMAINING.md`.


---
