> **Preserved from PR #53, reconciled 11 December 2026.** The body below is the text authored
> in PR #53 against base `f34ce91c15`. It is kept verbatim so the review, plan and proposal are not
> lost if #53 is closed. Everything that has since changed is recorded in the **Reconciliation**
> section at the end of the file, not by rewriting the original. Current code state: `4f4c63bed9`.
> See `docs/HANDOVER.md` for the live summary.

# Production vs staging difference and safe release plan (11 December 2026)

Read-only comparison. No deployment, migration or production write was performed.

## Measured difference

Production `https://paynex-api.sbn50088.workers.dev` serves the `3ac39fe5` build. Staging
`https://paynex-api-v2-staging.sbn50088.workers.dev` serves `main` (`f34ce91c15`).

| Page | Production bytes | Staging bytes | Identical? |
| --- | --- | --- | --- |
| `/admin` | 77,267 | 77,875 | **No — 4 differing lines** |
| `/` | — | — | Yes (same SHA-256 of body) |
| `/checkout` | — | — | Yes |
| `/personal` | — | — | Yes |
| `/pay` | — | — | Yes |
| `/v2-payments` | — | — | Yes |

The entire difference is PR #22 ("add merchant portal shortcut links to the admin navigation"):

```diff
+ .admin-nav a.portal-link{...}
+   <div class="admin-label admin-extra-label">MERCHANT WORKSPACE</div>
+   <a class="portal-link" href="https://paynex-api.sbn50088.workers.dev/" target="_blank" rel="noopener noreferrer" ...>↗ <span>Open Merchant Portal</span></a>
+   <a href="https://paynex-api.sbn50088.workers.dev/v2-payments.html" target="_blank" rel="noopener noreferrer">◇ <span>V2 Payment Operations</span></a>
```

Staging received it through `deploy-worker.yml` run `48614871672` (SUCCESS). Production never did, because the
guarded production release last ran at `3ac39fe5`, before PR #22 merged.

## Other drift between `3ac39fe5` and `main`

| Change | Runtime impact | Where it is live |
| --- | --- | --- |
| #22 admin nav links | dashboard HTML only | staging only |
| #46 LocalProof parser/battery UX | Android app only, no Worker change | app source on `main` |
| #48, #49, #50 docs and ops workflows | none | repo only |
| #51 CI permissions | CI only | repo only |
| #52 read-only audit workflow | CI only, manual trigger | repo only |

So the only user-visible production gap is the admin navigation block.

## Follow-up worth fixing before the next release

The two new links hard-code the production origin (`https://paynex-api.sbn50088.workers.dev/...`), so on staging
they navigate to production. Low severity, but it should be a relative path (`/` and `/v2-payments`) or an
env-driven value. Recommend a one-line follow-up PR, not a change to a PR already under review.

## Safe release plan (not executed)

Preconditions:

1. Merge order #51, #52, #50 approved by the owner; `main` green (`worker-tests`, `android-debug-apk`,
   `Deploy PAYNEX GitHub Pages`, `Deploy PAYNEX Staging API`).
2. Staging verified against `main`: `/admin` shows the shortcut, `/health` ok, sweep runs `completed` with zero
   duplicate reminder keys, public checkout still returns the server-fixed payable amount.
3. Decide whether this release also carries F2/F3/F6. If yes, the new migrations (`0034`, `0035`) must be in the
   same commit range so the release workflow applies them; if no, the release is dashboard-only and applies no
   new migration.
4. Fresh, explicit `DEPLOY-PRODUCTION` authorization for this release. The previous approval covered `3ac39fe5`
   only.

Release sequence (the existing guarded workflow does all of this):

1. `workflow_dispatch` on `deploy-production.yml` with `release_confirmation=DEPLOY-PRODUCTION` and
   `google_oauth_redirect_ready=true`, from the approved `main` SHA.
2. Step 1-3 of the job: install, full Worker regression suite, confirm required secrets exist (names only).
3. D1 export to the backup artifact, then preserve it as an artifact. Record the artifact id.
4. Apply migrations `0009`-`0033` (plus `0034`/`0035` only if they are in this release), then the schema
   verification queries. The job fails closed on an incomplete schema.
5. Deploy the Worker with the dashboard assets.
6. Health check `/health` for `"ok":true`, then the pending-only policy assertion.

Post-release verification (5 minutes, read-only):

- `/health` returns `{"ok":true,"mode":"collection-only","payment_status_policy":"pending_until_authorised_verification"}`.
- `/admin` contains `Open Merchant Portal` and matches `main` byte for byte.
- `/api/config` still reports Phase C `locked` and `trusted_live_bank_feed:false`.
- `/api/v1/personal/public/checkout/<unknown>` still 404 `link_not_found`.
- One production sweep run appears within a minute with `completed`, and reminder duplicate count stays 0.
- `ops-ledger-readonly-audit` run: all invariants 0.

Rollback:

- Worker: redeploy the previous version (`wrangler rollback` or re-run the workflow from `3ac39fe5`); the
  dashboard assets revert with it.
- D1: migrations in this range are additive (`CREATE TABLE/INDEX IF NOT EXISTS`), so a rollback of code does not
  require a data rollback. If a rollback is ever needed, restore from the release backup artifact into a new
  database first, verify it, and only then switch the binding.

## Current recommendation

Release is **safe to schedule** once #50-#52 are approved and the staging checks above pass. Nothing in this
document authorises a deployment; it requires a fresh explicit `DEPLOY-PRODUCTION` decision from the owner.

## Reconciliation (11 December 2026)

The gap has widened, which makes the release plan more necessary, not less:

| Environment | Then | Now |
| --- | --- | --- |
| Production | `3ac39fe5`, Cloudflare deployment `b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z` | **Unchanged**: same commit, same deployment id, same creation time |
| Staging | `main` at `f34ce91c15` | `main` at `4f4c63bed9`; Cloudflare deployment `7f4b0847-b905-439f-b190-a02c709aba48`, created `2026-12-11T07:10:39Z` |

Everything merged in #54 to #58 exists on staging only. The release plan in this document still applies
unchanged; no production deployment, migration or credential change has been performed.
