# Owner acceptance checklist

**Last verified commit:** `d627c816748f05008a25bea24734164a62ca4b0f` (PR #65 branch)
**`main`:** `b32ab2ab695ca2ca27d19973c60d52b332702`
**Date:** 11 December 2026
**Purpose:** the steps only the owner can perform, in order, before PAYNEX is treated as
released. Nothing here has been done on the owner's behalf, and no item below is claimed as
passed.

**How to read this file.** Each item carries an **Evidence** line: what the repository, the
test suite or a read-only check establishes today, and what it cannot. "Not executed" always
means exactly that. No key was created, no permission was changed and no payment was made in
this pass.

## A. Before any release

- [ ] **Set required reviewers on the `production` environment.**
  Settings → Environments → `production` → **Required reviewers** → add the reviewer(s) →
  **Save protection rules**.
  **Evidence:** API reports `protection_rules: []`, `can_admins_bypass: true`,
  `deployment_branch_policy: null`. The repository has **one** collaborator, so
  independent review needs a second GitHub account first. Steps and trade-offs:
  `docs/OWNER-BLOCKER-FINAL-2026-12-11.md` section 2.1.
- [ ] **Prevent self-review where supported.**
  **Evidence:** only viable once a second account is a collaborator; with one account it
  would make every release unapprovable.
- [ ] **Restrict the environment to `main`.**
  **Deployment branches and tags** → **Selected branches and tags** → rule `main`.
  **Evidence:** `deployment_branch_policy` is `null` today, so any branch a workflow file
  names could deploy.
- [ ] **Decide the administrator bypass policy.**
  **Evidence:** `can_admins_bypass: true`. Deselect **Allow administrators to bypass
  configured protection rules** if the gate must be absolute.
- [ ] **Protect `main`.**
  **Evidence:** `GET /branches/main/protection` returns `Branch not protected`, and the
  ruleset list is empty. Merges are currently unreviewed.
- [ ] **Review and merge PR #65.**
  **Evidence:** open, unmerged, `mergeable_state: clean`, base identical to `main`, CI
  green at `d627c816`, 0 reviews, 363/363 tests re-verified locally.
- [ ] **Decide the fate of PR #64 and the older documentation PRs #53, #43, #39.**
  **Evidence:** `docs/PR-INVENTORY-2026-12-11.md`. None were closed or edited.
- [x] **No action: `provider_events` is DEFERRED.** Provider event replay/dedup is outside
  the current product scope; the table is not created and no migration is added.
  **Evidence:** the six call sites are isolated behind disabled provider configuration and a
  signature check, so no current journey reaches them. `docs/CURRENT-SCOPE.md` section 2.

## B. The release itself

- [ ] Merge PR #65 to `main`.
- [ ] Confirm `main` is the commit you intend to release.
  **Evidence:** production is currently three commits behind `main`.
- [ ] Actions → **Deploy PAYNEX production (guarded)** → **Run workflow** → branch `main`.
- [ ] Enter the exact confirmation `DEPLOY-PRODUCTION`.
- [ ] Tick `google_oauth_redirect_ready` only after confirming the Google OAuth redirect URI
  is registered for the production Worker.
  **Evidence:** the agent cannot read the Google console; this input is your assertion.
- [ ] Approve the environment deployment when GitHub asks the required reviewer.
- [ ] Do not treat any earlier approval, commit message, PR comment or document phrase as
  authorization for this release.
  **Evidence:** `docs/INCIDENT-2026-12-11-PRODUCTION-GATE.md` - that is exactly how the
  unauthorized release happened.

## C. Merchant journey (needs a real merchant account)

Code-level evidence for every item below is in the 363-test suite, most directly
`worker/test/merchant-authz.test.js`, `merchant-upi.test.js`,
`merchant-upi.integration.test.js`, `merchant-limited-access.integration.test.js`,
`merchant-mode-onboarding.integration.test.js`, `limited-sandbox-api-keys.test.js`,
`public-checkout.test.js`, `upi-intent.test.js` and `payments-core.test.js`. A passing test
is not a live merchant walkthrough, so every box stays open.

- [ ] Merchant login with the owner's own account only. **Evidence:** Better Auth and admin
  secret-key flows are covered by `auth.integration.test.js` and
  `admin-secret-key.integration.test.js`; no live session was created.
- [ ] Dashboard loads with no console errors. **Evidence:** dashboard `200`; console output
  cannot be checked by a GET.
- [ ] Create an API key and confirm it is shown once and never again. **Evidence:**
  `limited-sandbox-api-keys.test.js` asserts hashed storage and one-time display. **Not
  executed** - creating a key is forbidden in this pass.
- [ ] Confirm the key reaches only its own merchant: a second merchant's order id must
  return not-found, not data. **Evidence:** `merchant-authz.test.js` plus the authorisation
  matrix merged in #63.
- [ ] UPI ownership verification: submit a UPI ID, confirm it stays `pending_review` and that
  no endpoint marks it verified. **Evidence:** `merchant-upi.test.js`,
  `direct-upi-ownership.test.js`; `0027` never sets `upi_ownership_verified`.
- [ ] Confirm a personal UPI account is not publicly eligible before verification.
  **Evidence:** `direct-upi-ownership.test.js`; production snapshot shows
  `upi_ownership_verified = 0` for the single merchant row.
- [ ] Storefront page renders and prices match the merchant record. **Evidence:**
  `merchant-limited-access.integration.test.js`; not rendered live in this pass.
- [ ] Create a payment link; confirm the payer page loads and a bogus token returns
  `link_not_found`. **Evidence:** `public-checkout.test.js` and
  `personal-lane.test.js` cover the token contract. The live bogus-token probe was **not**
  run here because it writes a rate-limit row.
- [ ] Checkout amount integrity: the payer cannot alter the amount. **Evidence:**
  `payments-core.test.js`, `phase3-checkout.test.js`.
- [ ] UPI intent generation produces a valid intent without claiming payment.
  **Evidence:** `upi-intent.test.js`.
- [ ] Reconciliation view shows the transaction as pending until evidence exists.
  **Evidence:** `reconciliation-replay-protection.test.js`, `ledger.test.js`; production
  health advertises `payment_status_policy: pending_until_authorised_verification`.
- [ ] Confirm no transaction is ever marked bank-verified from LocalProof observation.
  **Evidence:** `localproof.test.js` asserts `bank_verified: false`; the production
  snapshot's `localproof_observations` rows carry no confirmation authority.

## D. LocalProof device

- [ ] Device pairs and shows observation-only status. **Evidence:** `localproof.test.js`
  covers pairing and nonce handling; `0028` schema is applied in production.
- [ ] Observations appear without creating or confirming a payment. **Evidence:**
  `localproof.test.js`, `personal-lane.test.js`. Production has 12 observation rows and no
  transaction created from them.
- [ ] Killing and reopening the app does not duplicate observations. **Evidence:** nonce and
  dedupe logic is tested; the device behaviour itself is not.

## E. Operational

- [ ] CSP stays **Report-Only**. **Evidence:** `worker/src/csp-reports.js` documents the
  Report-Only policy; `csp_reports` does not exist in production yet, so collection is
  currently inert and reports are dropped safely.
- [ ] Review `docs/PRODUCTION-READINESS-REPORT.md` for the blocked items.
- [ ] Confirm the production health endpoint returns `{"ok":true,"mode":"collection-only"}`.
  **Evidence:** verified in this pass by read-only GET.
- [ ] Run the post-release probes in `docs/RELEASE-PREFLIGHT-CHECKLIST.md` section I.

## Out of scope for the agent

The agent did not and will not: create, revoke or rotate merchant keys, change merchant
permissions or UPI ownership status, create limited-access grants, run real-money tests,
enable CSP enforcement, deploy, dispatch, roll back, change environment or ruleset settings,
merge or close a pull request, or write to production D1.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.
