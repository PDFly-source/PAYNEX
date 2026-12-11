# PAYNEX handover

This file is the short entry point. The full history lives in `docs/PAYNEX-HANDOVER.md`, and the latest
verified state lives in `docs/PAYNEX-LATEST-WORK.md`.

## Current state (11 December 2026)

- `main`: `2b0fe9e384` (PRs #51, #52, #50 merged 11 December 2026; CI green). Production release: `3ac39fe5`, run 48608712190, SUCCESS. Verified 11 December 2026.
- Production Worker `https://paynex-api.sbn50088.workers.dev` serves the `3ac39fe5` build; repository
  changes merged after that commit are on staging, not production.
- Worker suite 234/234 passing; Android debug build and unit tests green; LocalProof observation-only
  boundary intact; Phase C locked; no custody, pooling or escrow tables exist.
- Owner acceptance: automated work complete, owner-only items outstanding. See
  `docs/OWNER-ACCEPTANCE-REPORT.md` and `docs/OWNER-ACCEPTANCE-REMAINING.md`.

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
