# Owner blocker: final preparation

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

**Date:** 11 December 2026
**Branch:** `main` at `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (PR #65 merged 13:21:22 UTC)
**`main`:** `b32ab2ab695ca2ca27d19973c60d52b332106702`
**Production:** `7f24c814afcb61266773867a4f1c2edbcfa16e0b`, Worker version
`f20ebc20-834b-4230-8b1d-c1501e1815ec`

## 1. Verified state

| Item | Verified value |
| --- | --- |
| `production` environment `protection_rules` | `[]` (empty) |
| `production` environment `can_admins_bypass` | `true` |
| `production` environment `deployment_branch_policy` | `null` |
| `github-pages` environment | separate, `branch_policy` rule present, custom branch policies enabled |
| `main` branch protection | **none** - API returns `Branch not protected` |
| Repository rulesets | **none** (empty list) |
| Repository collaborators | **1** (`PDFly-source`, admin) |
| Production dispatches since the incident | none (all later `push` runs skipped by the gate) |
| PR #65 CI at `d627c816` | build / worker-tests / android-debug-apk success, deploy skipped |
| Local gate + migration + wrangler-pin checks | PASS |
| Worker test suite | 363/363 pass |
| Production schema | reconciled from the pipeline's own D1 export artifact, see `docs/PROD-REPO-MIGRATION-RECONCILIATION.md` |

The workflow gate is now strong. The human layer is empty: with no reviewers on the
environment, no branch policy and no branch protection, a dispatch is approved by the same
single account that triggered it.

## 2. Exact owner instructions

All of this is GitHub UI work under **Settings**. Every label below is quoted exactly as
GitHub renders it, and every step is owner-only: the connected integration does not have,
and must not be given, the ability to change repository protection.

### 2.1 Add required reviewers to `production`

1. Repository → **Settings** → **Environments** → `production`.
2. Under **Deployment protection rules**, tick **Required reviewers**.
3. Enter the reviewer account(s). Up to 6 are allowed; one approval releases the job.
4. Click **Save protection rules**.

**The hard constraint:** the repository currently has exactly one collaborator
(`PDFly-source`). GitHub does not let the triggering actor approve when **Prevent
self-review** is on, so with one account there is no possible approver and the release
becomes permanently blocked. You have two honest options:

- **Option A (recommended):** add a second, trusted GitHub account as a collaborator with
  write access, add it as the required reviewer, and enable **Prevent self-review**. This is
  the only configuration where the environment is a real gate.
- **Option B:** keep the single account, add yourself as the reviewer and leave
  **Prevent self-review** unticked. The deployment then pauses and you click approve. This
  records an explicit human step and a timestamped approval, but it is not independent
  review. Say so in the release note if you choose it.

Do not add `github-pages` to the production reviewer list; Pages deploys on documentation
merges and would stall.

### 2.2 Prevent self-review

1. Same page, under **Required reviewers**.
2. Tick **Prevent self-review** ("prevent users from approving workflow runs that they
   triggered").
3. **Save protection rules.**

Only meaningful with Option A. With Option B this must stay off, or nothing can ever be
approved.

### 2.3 Restrict deployment branches to `main`

1. Same page → **Deployment branches and tags**.
2. Open the dropdown and choose **Selected branches and tags**.
3. **Add deployment branch or tag rule** → **Ref type: Branch** → name pattern `main` →
   **Add rule**.
4. **Save protection rules.**

This stops any future workflow file from deploying a feature branch to production, even if
someone edits the job condition. The workflow already requires `refs/heads/main`; this makes
it a repository rule instead of a promise in YAML.

### 2.4 Administrator bypass policy

Deselect **Allow administrators to bypass configured protection rules**, then **Save
protection rules**. The API currently reports `can_admins_bypass: true`.

Decision guidance:

- **Turn bypass off** if you want the gate to be absolute. Cost: if the reviewer account is
  unavailable, a release cannot proceed at all, including an emergency fix.
- **Leave bypass on** if you want a documented emergency path. Cost: the single admin
  account can release without a second approval, which is today's situation.

Recommended: turn bypass off once Option A exists, and record the emergency procedure in
`docs/RESTORE-RUNBOOK.md` rather than relying on bypass.

### 2.5 Protect `main` (currently unprotected)

The environment protects deployments, not merges. Recommended, in **Settings** →
**Rules** → **New ruleset** → **New branch ruleset**:

- Target: `main`.
- **Require a pull request before merging**.
- **Require status checks to pass**: `worker-tests`, `build` (from `worker-tests.yml` and
  `deploy-pages.yml`).
- **Block force pushes**.
- Leave bypass empty, or list only the owner account.

This is what stops a direct push to `main` from being the release vector that caused the
11 December incident in the first place.

### 2.6 Then, and only then, the release decision

1. Review PR #65 (green, clean, 0 reviews) and merge it, or request changes.
2. Decide #64 (superseded by #65), and the older documentation PRs #53, #43, #39. See
   `docs/PR-INVENTORY-2026-12-11.md`.
3. Nothing to decide about `provider_events`. It is **DEFERRED** future scope, not required
   for the current product, and it is not part of this release. See
   `docs/CURRENT-SCOPE.md`.
4. For any release: Actions → **Deploy PAYNEX production (guarded)** → **Run workflow** →
   branch `main` → confirmation `DEPLOY-PRODUCTION` → tick `google_oauth_redirect_ready`
   only after the Google redirect URI is really registered → approve the environment
   deployment.

## 3. Read-only access to production D1: options investigated

The question was how to verify production schema and migration state without asking you to
paste a secret into chat. Four routes exist; one is already proven.

| Option | How it works | Secret handling | Status |
| --- | --- | --- | --- |
| **A. Pipeline D1 export artifact** | Every release exports a full D1 dump and uploads it as an artifact with 30-day retention. Downloading an artifact is a read-only GitHub API call. | none | **proven in this pass**: artifact `16509586420` from run `48760007539` produced the reconciliation report |
| **B. Existing read-only ops workflow** | `.github/workflows/ops-d1-readonly-verification.yml` (dispatch, matrix `production`/`staging`) and `ops-ledger-readonly-audit.yml` run SELECT-only queries with the existing `CLOUDFLARE_API_TOKEN` secret | none leaves GitHub | available, **not dispatched** (this pass forbids dispatch) |
| **C. Owner-run local read-only** | You run `npx wrangler@4.173.0 d1 execute paynex-db --remote --command "SELECT ..."` after `wrangler login`, or use the Cloudflare dashboard D1 console | stays on your machine | recommended for a one-off deep check |
| **D. Scoped Cloudflare API token** | Create an Account API token with **D1: Read** only and enter it through the platform's secure secret form, never in chat | encrypted, revocable | possible, not needed now |

Recommendation: rely on **A** for release-time evidence (it costs nothing and is already
produced), use **C** if you want an independent read, and treat **D** as unnecessary until a
question cannot be answered from an artifact. A D1 read-only token still cannot see
Cloudflare Time Travel bookmarks or account-level audit logs, so it does not replace the
dashboard.

## 4. Verdict

**READY FOR OWNER REVIEW: yes.**
PR #65 is complete, green, clean against `main`, independently re-verified in this pass
(gate check, migration check, wrangler pin, 363/363 tests), and it closes the exact mechanism
that released production without approval. Production migration state is now reconciled
against a real snapshot instead of being unknown.

**READY FOR PRODUCTION: no.**
Four things are missing and none of them can be done by the agent:

1. `production` has no required reviewers, so the environment protects nothing.
2. `main` is unprotected, so a merge is not reviewed either.
3. Only one collaborator exists, so independent review is not possible until a second
   account is added.
4. No release approval exists for `main`, and `0034`-`0036` are still unapplied in
   production.

Additionally, production runs code three commits behind `main`, and `0034`-`0036` (all
current-scope: rate-limit retention, admin session revocation, CSP report collection) are
unapplied. `provider_events` is deferred future scope and is not a release blocker.

## 5. What was and was not done in this pass

**Done (read-only):** PR #65 head, diff, files, CI, reviews and comments rechecked;
environment, branch and ruleset protection inspected; production D1 export artifact
analysed; incident run log analysed for migration skips and Worker version; Worker test
suite, gate check, migration check and wrangler-pin check run locally; all 15 open PRs
inventoried with divergence and dependencies; live health, site and dashboard probed with
GET only; documentation updated.

**Not done, by rule:** no deployment, no dispatch, no rollback, no remote D1 write or
migration, no secret or key change, no merchant permission change, no real-money
transaction, no merge, no PR closure, no environment or ruleset modification.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.


---
