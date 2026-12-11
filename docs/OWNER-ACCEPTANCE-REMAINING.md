# PAYNEX owner acceptance — remaining owner-only work

Everything the agent could execute safely is done and recorded in `docs/OWNER-ACCEPTANCE-REPORT.md`.
The items below need the owner, either because they require a real payment, a physical device, an
interactive login the agent must not fabricate, or an approval the agent must not self-grant.

## 1. Real low-value payment with independent receipt verification

Why only you: it moves real money into your own UPI account and needs your bank/UPI app as the
independent source of truth.

Steps:
1. Open the merchant dashboard and create one fixed-amount personal payment link for the smallest amount
   you are willing to test (for example ₹1).
2. Pay it from your own UPI app to the merchant's own VPA. Keep the UPI reference (UTR/RRN).
3. Confirm the credit in the bank/UPI statement, not from the PAYNEX screen.
4. Expect: order `pending` → `observed_paid` only after a signed LocalProof observation, and `confirmed`
   only after your explicit attestation. `bank_verified` must stay `false` in every response.
5. Record: link token, order id, amount, UTR, timestamps, and the resulting statuses.

Do not send the UTR or any key material to the agent in chat; keep it in your own notes.

## 2. Physical Android device test (LocalProof)

APK: artifact `16435587403` (`paynex-localproof-debug-apk`), `app-debug.apk`, SHA-256
`2d02afb2bdfce6d0ec9dfd0d122a7fc84a1d8a489ae4eb351aed2f0caf43fce8`, expires 2026-12-24.

Checklist:
- [ ] Install the APK and grant Notification Access.
- [ ] Set the Worker URL and merchant API key in the app.
- [ ] Enroll the device; confirm `status: active` in the dashboard device list.
- [ ] Send a real ₹1 UPI credit to the enrolled VPA; confirm the app detects the notification.
- [ ] Confirm the app shows parser counters only, never notification text.
- [ ] Remove battery optimization and confirm background delivery still works.
- [ ] Airplane mode during a credit, then restore network: confirm the queue retries and delivers once.
- [ ] Send the same credit twice: confirm no duplicate observation (409 handled silently).
- [ ] Revoke the device in the dashboard, then send another credit: confirm it is rejected and no
      observation is stored.
- [ ] Confirm the order moves to `observed_paid` but never `confirmed` without your attestation.

Report the parser version shown (`android-0.3.1`) and the timestamps you observed.

## 3. Interactive merchant-session journeys

Why only you: these need a real merchant credential. The merchant workspace page (`/v2-payments`) connects
with a merchant **API key** held only in page memory (it is not a Google/email session; Google and verified-email
sessions belong to the account/admin portal). The agent will not fabricate or replay either credential, and a
merchant API key is a secret it must not receive in chat.

- Merchant login with an API key issued from the admin console (create it there, then use it in the page or
  place it in the agent secret store if you want the agent to run the read-only journeys); confirm the session
  is memory-only and one merchant cannot read another merchant's data.
- Onboarding and KYC/KYB status; private KYC upload and retrieval.
- UPI configuration save and its ownership state display.
- Payment link create / list / disable from the merchant UI.
- Orders, payment attempts, reconciliation, ledger view, webhooks and billing pages.

The OxigenDev merchant currently has two records. The canonical active record `2f7f7a91-c597-4bae-8956-f5c089a35cb4`
holds 1 active API key, limited access, a UPI id, 2 transactions, 2 payment links, 3 LocalProof devices,
10 observations and 2 open reconciliation cases. The duplicate `pending` record
`84589f1c-ffc1-4a3a-8fab-10ba2c158e65` holds no API key, no transactions, no orders, no payment links and no
devices: it has exactly three referencing rows. Merchant-session tests should be run against the canonical
record only. The hard-delete impact assessment for the duplicate is in
`OXIGENDEV-HARD-DELETE-IMPACT-REPORT.md`; **no deletion has been authorized or executed.**

## 4. Credential rotation approval

- Decide whether to rotate `ADMIN_ACCESS_KEY`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`,
  `WEBHOOK_ENCRYPTION_KEY` and `CLOUDFLARE_API_TOKEN`, and approve the rotation window.
- The agent will not rotate or revoke credentials without that explicit approval.

## 5. Open PR and historical bookkeeping decisions

| Item | Recommendation |
| --- | --- |
| PR #53 | **Open and unmerged.** It is the only place holding `docs/OWNER-ACTION-CHECKLIST.md`, `docs/SECURITY-REMEDIATION-PROPOSAL.md`, `docs/PROD-STAGING-DIFFERENCE-AND-RELEASE-PLAN.md` and `docs/PR-REVIEW-20261211.md`. Its base is `f34ce91c15`, two merges behind `main`, so it needs a rebase before any merge decision. Merging it is not authorized. |
| PR #43, #39 | Close. Both conflict with `main` and are superseded by `docs/POST-RELEASE-VERIFICATION-20261210.md` and this report. |
| PR #31 (draft) | Retain as draft until you decide whether a separate native owner Android app is in scope; it conflicts and adds a second app plus workflow. |
| PR #16, #15 (draft) | Close. Their foundation is already on `main` via migrations `0018`–`0021`; they are 140 commits stale. |
| PR #13, #12, #11, #10, #9, #7, #6 (drafts) | Review and close unless one is still wanted; all predate the current architecture. |
| ₹2.02 bookkeeping | Two real ₹1.01 credits were never recorded. The production ledger currently has **zero** journals and **zero** entries, so nothing is inconsistent; decide whether to record them as an opening balance note or leave them as a historical exception. No financial record will be altered without your instruction. |
| PR for this report | Merged as PR #50 (`2b0fe9e384`); PR #54 later refreshed the SHAs to `63e2cf6cee`. |

## 6. After the next authorized production release

Once you approve a new `DEPLOY-PRODUCTION` release, re-verify:
- `/admin` shows the "Open Merchant Portal" shortcut (PR #22).
- `/health` still returns `{"ok":true}` and the pending-only payment policy.
- The sweep keeps writing `completed` runs with zero duplicate reminder keys.
- The production dashboard matches `main`.
