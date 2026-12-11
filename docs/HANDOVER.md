# PAYNEX handover

This file is the short entry point. The full history lives in `docs/PAYNEX-HANDOVER.md`, and the latest
verified state lives in `docs/PAYNEX-LATEST-WORK.md`.

> **SHA convention.** `63e2cf6cee` is the last commit that changed code, workflows or dependencies (PR #54).
> The documentation reconciliation that carries this file is docs-only commit `64b9c93`; further docs-only
> commits change the branch SHA but not the deployed or code state. Quote `63e2cf6cee` for code state and the
> newest `docs:` commit for documentation state.

## Current state (11 December 2026)

- `main`: `63e2cf6cee` — PR #54 squashed on 11 December 2026. The previous main was `2b0fe9e384`, which
  carried PRs #50, #51 and #52. `docs/PAYNEX-LATEST-WORK.md` holds the detailed record.
- Production release: commit `3ac39fe5`, workflow run 48608712190, SUCCESS. Cloudflare deployment ID
  `b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z`. Production was **not** redeployed
  by PR #54 and still serves that build.
- Staging: latest deployment `df0e0e0b-977d-488b-b9a8-369c733462bc`, created `2026-12-11T04:24:54Z`. PR #54
  touched only `.github/workflows/**` and `docs/**`, so it triggered no staging deploy; staging still serves
  the build from before #54.
- CI on `63e2cf6`: Worker tests PASS, Android debug build PASS, Pages build PASS, guarded production deploy
  SKIPPED (no `DEPLOY-PRODUCTION` authorization). The first post-merge Android attempt failed on Maven
  Central HTTP 429 and passed on rerun; that was an upstream registry limit, not a code failure.
- PR #53 is **open and unmerged**. It is the only documentation PR that still carries content not on `main`:
  `docs/OWNER-ACTION-CHECKLIST.md`, `docs/SECURITY-REMEDIATION-PROPOSAL.md`,
  `docs/PROD-STAGING-DIFFERENCE-AND-RELEASE-PLAN.md` and `docs/PR-REVIEW-20261211.md` exist only in that PR.
- Worker suite 234/234 passing; LocalProof observation-only boundary intact; Phase C locked; no custody,
  pooling or escrow tables exist.
- Owner acceptance is **not** complete: automated checks pass, owner-only and physical-device items are
  outstanding. See `docs/OWNER-ACCEPTANCE-REPORT.md` and `docs/OWNER-ACCEPTANCE-REMAINING.md`.

## Where to look

| Topic | Document |
| --- | --- |
| Full handover history | `docs/PAYNEX-HANDOVER.md` |
| Latest verified work | `docs/PAYNEX-LATEST-WORK.md` |
| Post-release verification | `docs/POST-RELEASE-VERIFICATION-20261210.md` |
| Owner acceptance | `docs/OWNER-ACCEPTANCE-REPORT.md`, `docs/OWNER-ACCEPTANCE-REMAINING.md` |
| Backup / restore | `docs/RESTORE-RUNBOOK.md` |
| Personal collection lane | `docs/PERSONAL-COLLECTION-MODE.md`, `docs/PERSONAL-UPI-SAFETY-AND-LIMITATIONS.md` |
| Verification boundary | `docs/UPI-INTENT-AND-VERIFICATION-BOUNDARY.md`, `docs/PROVIDER-ELIGIBILITY-AND-GO-LIVE.md` |
| LocalProof | `docs/LOCALPROOF-STATUS.md` |

## Rules that must not be relaxed

1. No production deployment without a fresh, explicit `DEPLOY-PRODUCTION` authorization.
2. Customer funds never touch PAYNEX: no wallet, no pooling, no escrow, Phase C stays locked.
3. LocalProof produces observations only; `confirmed` needs the owner's attestation; `bank_verified` stays
   false without a trusted bank/provider source.
4. Never fabricate a payment, UTR, session or test result.
