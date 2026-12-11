# Incident: unauthorized production release on 11 December 2026

Status: contained. No rollback performed. Production runs `7f24c814af`.
Everything below is either **confirmed** from GitHub Actions data and live read-only
probes, or explicitly marked **unverified**.

## Summary

Merging PR #60 released the production Worker and dashboard without owner approval.
The release gate matched the approval phrase anywhere inside the squash commit
message, and that commit's body quoted the phrase while describing the gate itself.

## Confirmed timeline (UTC)

| Time | Event |
| --- | --- |
| 10:03:23 | PR #59 squash-merged to `main` as `fba46469cc` |
| 10:03:40 | PR #60 squash-merged to `main` as `7f24c814af` |
| 10:05:18 | `Deploy PAYNEX production (guarded)` run `48760007539` job `production-release` starts |
| 10:06:50 | Job completes **success**: migrations, schema verification, Worker + dashboard deploy, health check |
| 10:07:27 | PR #62 merged as `e984bf03fc`; its production run is **skipped** |
| 10:07:43 | PR #61 merged as `09b2c26e5f`; production run **skipped** |
| 10:07:59 | PR #63 merged as `b32ab2ab69`; production run **skipped** |

## Root cause (confirmed)

`deploy-production.yml` gated the release job with:

`contains(github.event.head_commit.message, 'DEPLOY-PRODUCTION')`

Squash merging produced a 64-line commit body for `7f24c814af`. That body included
documentation text ending "…and keep its DEPLOY-PRODUCTION gate", so the phrase
appeared once inside prose. The condition matched and the job ran.

Contributing factor: the repository's `production` environment has **no protection
rules** (confirmed via the environments API: `production` → `protection_rules: []`,
no branch policy). Nothing required a human reviewer, so the text match was the only
gate.

## Impact (confirmed)

- Worker and dashboard deployed from `7f24c814af` (the #59 + #60 content).
- 29 migration steps ran (steps 10-29 of the job), covering the 0009 to 0033 families,
  including `0031_personal_collection_lane`, `0032_public_checkout_links` and
  `0033_personal_sweep`.
- Production now serves the payer page (`/pay?t=` → 200) and the public checkout route
  (bogus token → `link_not_found`), so public checkout is live in production.
- `/api/csp-report` exists in production (`GET` → 405, POST-only route present).
- Owner routes without a key still return 401; admin routes return 401.

## Not affected (confirmed by read-only probes)

- `/health` reports `ok:true, mode:collection-only`.
- No payment confirmation, ledger write, refund or money movement was performed by the
  pipeline. The release workflow runs migrations, deploys the Worker and dashboard, and
  checks health; it contains no payment or ledger calls.
- CSP remains Report-Only. No enforcement was enabled.

## Migration gap (confirmed, and separate from the incident)

`deploy-production.yml` references migrations only up to `0033`. Migrations
`0034_rate_limit_prune`, `0035_admin_sessions` and `0036_csp_reports` are applied by
the staging workflow but **not** by the production workflow, so the incident release
did not apply them. Consequence: the deployed CSP collector has no `csp_reports` table
to write to. Its storage failure path is swallowed by design, so it will answer 204 and
store nothing.

**Unverified:** the live production schema itself, because that needs Cloudflare D1
access. The conclusion above is from workflow coverage, not a schema query.

## Blast radius of the gap

- CSP collection in production is a no-op until `0036` is applied. No security
  regression: the collector is additive and observation-only.
- `admin_sessions` and the rate-limit prune index are absent in production. Admin
  authentication returned 401 in probes, so no fail-open behaviour was observed, but
  the session table should be treated as missing until verified.

## Corrective actions in this change

1. Push events can no longer release production. `on:` is `workflow_dispatch` only.
2. The job condition requires `github.event_name == 'workflow_dispatch'` plus exact
   equality on the confirmation input plus the OAuth acknowledgement input.
3. `scripts/check-production-gate.mjs` fails CI if the workflow regains a push or PR
   trigger, reads `github.event.head_commit`, uses `contains()` in the gate, loses the
   exact comparison, or loses the protected environment.
4. Nine regression tests in `worker/test/production-gate.test.js` cover phrase-in-body,
   phrase-in-subject, phrase-in-PR, push-with-phrase, wrong confirmation, missing
   environment, unsafe job condition, and the approved dispatch path.
5. Production migration coverage extended to `0034`, `0035` and `0036`, with schema
   verification for `csp_reports` and `admin_sessions` before the Worker rollout.

## Remaining risks

- The `production` environment still has no required reviewers. Until an owner adds
  them, a manual dispatch by anyone with write access can release.
- Production currently runs the **looser** CSP caps (5 per request, 60 per minute)
  because #62 merged after the unauthorized release. The tightened 1/20 caps are in
  `main` but not deployed.
- Production runs `7f24c814af`, behind `main` at `b32ab2ab69`.

## Owner approvals required

- Merging this remediation PR.
- Adding required reviewers to the `production` environment (GitHub UI; steps in
  `docs/PRODUCTION-RELEASE-SAFETY.md`).
- Deciding the production remediation: a fresh approved release from current `main`,
  or a Worker rollback to `3bdec21`.
- Any future release, with a fresh explicit confirmation.
