> **Preserved from PR #53, reconciled 11 December 2026.** The body below is the text authored
> in PR #53 against base `f34ce91c15`. It is kept verbatim so the review, plan and proposal are not
> lost if #53 is closed. Everything that has since changed is recorded in the **Reconciliation**
> section at the end of the file, not by rewriting the original. Current code state: `4f4c63bed9`.
> See `docs/HANDOVER.md` for the live summary.

# Owner action checklist (11 December 2026)

Six items need you. Everything else in owner acceptance is done and recorded in
`docs/OWNER-ACCEPTANCE-REPORT.md`. Never paste a secret, API key or UTR into chat; the agent reads secrets only
from the secret store and does not need them in conversation.

## 1. Merchant interactive login (OxigenDev)

The merchant workspace (`/v2-payments`) authenticates with a merchant **API key** held only in page memory. It is
not a Google session; Google/verified-email sessions belong to the account/admin portal.

1. Open `https://paynex-api.sbn50088.workers.dev/admin` and sign in with your admin secret key.
2. Pick the merchant you want as the production merchant. There are two records: `OxigenDev` `active`
   (1 active API key, limited access, no UPI id) and a second `OxigenDev` `pending` (0 keys). Decide which one is
   real before issuing keys.
3. Issue (or rotate) one merchant API key for that merchant from the admin console.
4. Open `/v2-payments`, paste the key, press **Connect securely**. Expected: the workspace loads, the key stays in
   memory only, and `Not connected` flips to the merchant name.
5. Check: profile, UPI configuration (should be empty and safe to display), payment links list, orders,
   transactions, reconciliation, ledger, webhooks, billing. Expect no cross-merchant data.
6. If you want the agent to run the read-only merchant journeys instead, put the key in the secret store under a
   new name and say so; do not paste it in chat.

Record: merchant id used, which record is canonical, any page that fails to load.

## 2. LocalProof physical-device test

APK: artifact `16435587403` (`paynex-localproof-debug-apk`), `app-debug.apk`, 2,686,041 bytes, SHA-256
`2d02afb2bdfce6d0ec9dfd0d122a7fc84a1d8a489ae4eb351aed2f0caf43fce8`, artifact expires 2026-12-24.

1. Download the artifact from the `PAYNEX worker tests` run `48615588342` and install `app-debug.apk`.
2. Grant Notification Access. Confirm the app reports parser `android-0.3.1`.
3. Set the Worker URL and the merchant API key, then enroll the device.
4. Confirm the device shows `active` in the dashboard device list.
5. Send a real ₹1 UPI credit to the enrolled VPA. Confirm the app detects it and shows parser counters only, never
   notification text.
6. Remove battery optimisation for the app; send another credit and confirm background delivery still works.
7. Airplane mode during a credit, then restore network: confirm the queue retries and delivers exactly once.
8. Send the same credit twice: confirm one observation, no duplicate (a 409 is handled silently).
9. Revoke the device in the dashboard, then send another credit: confirm rejection and no stored observation.
10. Confirm the order reaches `observed_paid` at most, and `confirmed` only after your attestation. `bank_verified`
    must stay `false`.

Record: parser version, timestamps, device id, and the resulting order statuses.

## 3. Real ₹1 payment and independent receipt verification

1. Create one fixed-amount personal payment link for ₹1 from the merchant workspace.
2. Pay it from your own UPI app to the merchant's own VPA; keep the UTR/RRN in your notes, not in chat.
3. Verify the credit in your bank/UPI statement, not from the PAYNEX screen.
4. Expect: order `pending` -> `observed_paid` (only with a signed observation) -> `confirmed` only after your
   explicit attestation.
5. Record: link token, order id, amount, UTR, timestamps, statuses.

## 4. Credential rotation

Decide and approve, then the agent can do the mechanical parts if you want:

1. `ADMIN_ACCESS_KEY` (worker secret, 64 hex). Rotating invalidates every admin cookie immediately.
2. `BETTER_AUTH_SECRET` (session signing). Rotating signs out every account session.
3. `GOOGLE_CLIENT_SECRET` (rotate in Google Cloud console first, then the Worker secret).
4. `WEBHOOK_ENCRYPTION_KEY` (re-encrypt existing webhook secrets in the same window).
5. `CLOUDFLARE_API_TOKEN` (used by GitHub Actions; rotate in Cloudflare, update the repo secret).

Rules: rotate one at a time, verify `/health` and one login after each, and never during a release window.
Nothing was rotated or revoked.

## 5. PR #31 decision (native owner Android app)

- It is a draft, conflicts with `main`, and adds a second Android app plus a workflow.
- Decide: in scope (then it needs a rebase, its own CI job and device QA) or out of scope (then close it as
  superseded by the web admin console).
- Recommendation: keep as draft until the web admin console work settles, then decide. No action taken.

## 6. Historical ₹2.02 bookkeeping

- Two real ₹1.01 credits were never recorded.
- The production ledger currently has zero journals and zero entries, so nothing is internally inconsistent.
- Decide: record them as an opening balance note (documented, no fabricated transaction), or leave them as a
  historical exception.
- No financial record was altered and none will be without your explicit instruction.

## After you finish

Tell the agent which items are done. It will then re-verify the observable parts (device status, order statuses,
ledger invariants) read-only and update `docs/OWNER-ACCEPTANCE-REPORT.md` and `docs/OWNER-ACCEPTANCE-REMAINING.md`.

## Reconciliation (11 December 2026)

| Checklist item | Status |
| --- | --- |
| Admin session verification (F3) | **Done by the agent on staging** on 11 December 2026: login, session creation, listing, single revocation, revoke-all with `keep_current=1`, logout revocation, pre-migration cookie rejection, forced re-login, audit row creation, expired and forged cookie rejection, cross-origin rejection. 24/24 checks passed. |
| Everything else | **Still open and still yours.** No real payment, merchant session, physical-device run, credential rotation or duplicate-merchant decision has been performed by the agent. |

Staging evidence for the F3 row is in `docs/PAYNEX-LATEST-WORK.md` under "Staging completion".
