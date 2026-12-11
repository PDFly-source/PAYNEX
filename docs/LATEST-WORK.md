# PAYNEX latest work

Canonical long-form log: `docs/PAYNEX-LATEST-WORK.md`. This file records the newest pass.

> **SHA convention.** `63e2cf6cee` is the last commit that changed code, workflows or dependencies (PR #54).
> The documentation reconciliation that carries this file is docs-only commit `64b9c93`; further docs-only
> commits change the branch SHA but not the deployed or code state. Quote `63e2cf6cee` for code state and the
> newest `docs:` commit for documentation state.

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
