# OxigenDev limited-access implementation

## Implemented in PR #23

- Additive D1 grant/revoke table with actor, reason and timestamps.
- Admin-only grant/revoke endpoint and merchant queue indicator/action.
- Dedicated verified-account session lookup that requires an active, non-revoked limited-access grant and does not require changing merchant live status.
- Limited merchant workspace API for storefront drafts.
- Isolated sandbox checkout records for UPI QR, UPI Intent, card, net banking and wallet method simulation.
- Merchant portal UI for storefront drafts and sandbox test records.
- Regression tests for access separation, admin authorization ordering and sandbox/live data isolation.

## Important separation

Limited access is not full merchant activation. The merchant's live status remains pending; no live API key is issued. Sandbox outcomes are simulated and do not update live orders, transactions, fulfilments, subscriptions, payment webhooks or ledger journals.

A personal UPI ID is not evidence of business-account ownership. Direct public UPI collection remains unavailable until a merchant-eligible business account and independent ownership evidence are reviewed. Card, net banking and wallet remain test simulations until the merchant has an approved provider/acquirer integration.

## Payment methods available to OxigenDev

| Method | Limited mode | Live mode |
|---|---|---|
| UPI QR / UPI Intent | Simulated sandbox | Requires eligible merchant business UPI and authorised confirmation path |
| Cards | Simulated sandbox | Requires approved PSP/acquirer |
| Net banking | Simulated sandbox | Requires approved PSP/acquirer |
| Wallets | Simulated sandbox | Requires approved provider |

## Mode-aware onboarding update (2026-11-30)

- Shared Identity KYC and Business KYB review states are stored separately from independent Mode A, Mode B and Mode C eligibility states.
- Verified applicants can save a UPI ID and choose personal/business account type before merchant activation. Updating or clearing the UPI ID resets ownership verification; personal UPI is never marked as business-owned.
- Admin mode reviews require a reviewer note and shared Identity + Business approval before approving a mode or UPI ownership. Identity/business decisions are also mirrored into the existing merchant review queue used by merchant activation.
- Mode A can be reviewed for manual UPI use, but UPI QR/Intent never confirms payment. Public live collection still requires the applicable merchant eligibility and independent ownership evidence.
- Mode B statement ingestion is deliberately blocked: CSV import and bank-feed integrations are not configured for this deployment. Admin cannot mark Mode B approved until an authenticated source and reconciliation tests exist.
- Mode C approval requires an active live provider connection for the selected provider; provider name entry alone is not approval.
- Evidence fields currently accept reference IDs only. Secure document upload/storage, document inspection and statement ingestion are not implemented. Do not upload raw identity or bank data into the JSON reference field.

## Staging rollout — 2026-11-30

- Owner-approved staging rollout completed. D1 export/backup was completed before migrations.
- Staging D1 `paynex-v2-staging` has the limited-access, workspace/sandbox, mode-onboarding and private-KYC tables (`0023`–`0026`).
- Staging Worker `paynex-api-v2-staging` deployed successfully. The latest deployment workflow at commit `7f9895adee68188cc5f37ab5f03c96c1541586b0` passed (run `46483006984`); Worker regression tests passed (run `46483015168`); GitHub Pages validation/build passed (run `46483015230`).
- Staging Worker secrets include `WEBHOOK_ENCRYPTION_KEY`; values were not read or exposed.
- Health contract remains collection-only and payment status remains pending until authorised verification.
- No production Worker or production D1 change was made. OxigenDev's production merchant record and personal UPI ID were not copied into staging.

## Implemented onboarding capabilities

- Verified-session merchant can save their identity/business structure, selected modes A/B/C, UPI ID and account type. A changed UPI/evidence/source/provider selection resets the corresponding prior review state.
- KYC evidence accepts PDF/JPEG/PNG up to 256 KB, validates basic file signatures, encrypts bytes with AES-GCM using `WEBHOOK_ENCRYPTION_KEY`, and stores encrypted ciphertext in private D1. Only the verified applicant and authenticated admin review routes can list/retrieve their respective documents.
- Admin can download and review uploaded documents with a required reviewer note. Identity, business and bank/UPI ownership approvals require the corresponding evidence document to have been individually approved first.
- Mode B CSV import is implemented with 256 KB / 500-row limits, exact reference + amount + currency + date matching, duplicate/mismatch/manual-review states and audit logging. Uploaded CSV is explicitly unauthenticated evidence; it never marks a transaction paid.
- Mode C approval requires a linked merchant and a provider connection already active for live use. No provider was enabled by this staging rollout.
- Limited merchant workspace, draft-only storefront, sandbox checkout and admin grant/revoke controls remain separate from live payment/order/ledger state.

## Remaining verification and release gates

- PR #23 remains draft and unmerged. The code is mergeable and the latest staging, Worker test and Pages checks listed above passed.
- A real verified Google-session sign-in is still needed to submit and read back the OxigenDev applicant profile, save `kr69@ptyes` as a personal UPI profile, upload real evidence, and verify the admin review workflow. No real user documents were uploaded as part of automated deployment.
- KYC content validation is signature-level only; no malware scanning or automated document authenticity check is claimed. Encrypted evidence currently resides in D1 (no R2 bucket was available); retention/deletion controls still need a defined operational policy.
- Mode B CSV import is a reconciliation aid only. A bank-authenticated feed or independently verified original statement is required before any automated bank-confirmed status can be claimed.
- Mode C requires the merchant's own eligible approved provider credentials/connection and server-side verification. No Mode C provider integration was activated here.
- Personal UPI can be saved as a profile but is not business-ownership evidence and does not itself authorise commercial collection. No live collection, API key issuance or merchant activation was granted.
- Production Worker/D1 were not changed. Production release remains gated by a fresh `DEPLOY-PRODUCTION` confirmation and a confirmed production Google OAuth redirect readiness input.

## Mode A / B / C onboarding (PR #23 follow-up)

- Migration `0025_merchant_mode_aware_onboarding.sql` stores a shared applicant KYC/KYB profile and independent review states for Mode A, Mode B, Mode C and UPI ownership.
- Verified applicants can save a UPI ID before live merchant activation. The UPI ID is validated and stored against the applicant profile; if a matching merchant row already exists, its configured UPI profile is updated with ownership reset to unverified.
- Personal UPI is explicitly distinguished from business UPI. Saving a personal UPI ID does not prove business ownership, approve commercial collection, issue API keys or confirm a payment.
- Mode A review is manual/evidence-based; Mode B records the statement source (CSV or authorised bank feed) and requires provenance/matching review; Mode C requires an approved provider connection and server-to-server confirmation.
- Admin endpoints expose the review queue and separate decisions for identity, business, each mode and UPI ownership. All decisions are audited.
- Merchant portal captures selected modes, UPI ID/account type, statement source, provider code, evidence reference IDs and compliance acknowledgement. Evidence references are metadata only; this form is not a secure document upload vault and must not receive raw Aadhaar/PAN/bank-account numbers or document contents.
- The new migration is wired into production, V2 staging and Worker staging workflows. Production remains gated by the existing explicit release confirmation; no deployment has been performed from this branch.
