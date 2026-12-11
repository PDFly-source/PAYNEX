# PAYNEX latest work

Canonical long-form log: `docs/PAYNEX-LATEST-WORK.md`. This file records the newest pass.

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
