# Owner acceptance checklist

**Last verified commit:** `726864a2a5fa040f51f535069f67ade4e2a15a3f`
**Date:** 11 December 2026
**Purpose:** the steps only the owner can perform, in order, before PAYNEX is treated as
released. Nothing here has been done on the owner's behalf, and no item below is claimed
as passed.

## A. Before any release

- [ ] **Set required reviewers on the `production` environment.**
  Repository → Settings → Environments → `production` → Required reviewers → add at least
  one reviewer (ideally two) → Save. Current verified state: `protection_rules` is an
  **empty array**, `can_admins_bypass` is `true`, and `deployment_branch_policy` is `null`.
  Until this changes, the environment protects nothing.
- [ ] **Restrict the environment to `main`.**
  Same page → Deployment branches and tags → Selected branches → add `main`.
- [ ] Decide whether admins may bypass. Default is yes; if the goal is a hard gate, turn
  bypass off after the reviewer list exists.
- [ ] Review and merge PR #65 (release gate hardening). It is open, green and unmerged.
- [ ] Decide the fate of PR #64 (superseded exact-match gate attempt) and the older
  documentation PRs (#53, #43, #39). None were closed by the agent.

## B. The release itself

- [ ] Merge PR #65 to `main`.
- [ ] Confirm `main` is the commit you intend to release.
- [ ] Actions → `Deploy PAYNEX production (guarded)` → Run workflow → branch `main`.
- [ ] Enter the exact confirmation `DEPLOY-PRODUCTION`.
- [ ] Tick `google_oauth_redirect_ready` only after confirming the Google OAuth redirect
  URI is registered for the production Worker.
- [ ] Approve the environment deployment when GitHub asks the required reviewer.
- [ ] Do not treat any earlier approval, commit message, PR comment or document phrase as
  authorization for this release.

## C. Merchant journey (needs a real merchant account)

- [ ] Merchant login with the owner's own account only.
- [ ] Dashboard loads with no console errors.
- [ ] Create an API key and confirm it is shown once and never again.
- [ ] Confirm the key reaches only its own merchant: a second merchant's order id must
  return not-found, not data.
- [ ] UPI ownership verification: submit a UPI ID, confirm it stays `pending_review` and
  that no endpoint marks it verified.
- [ ] Confirm a personal UPI account is not publicly eligible before verification.
- [ ] Storefront page renders and prices match the merchant record.
- [ ] Create a payment link; confirm the payer page loads and a bogus token returns
  `link_not_found`.
- [ ] Checkout amount integrity: the payer cannot alter the amount.
- [ ] UPI intent generation produces a valid intent without claiming payment.
- [ ] Reconciliation view shows the transaction as pending until evidence exists.
- [ ] Confirm no transaction is ever marked bank-verified from LocalProof observation.

## D. LocalProof device

- [ ] Device pairs and shows observation-only status.
- [ ] Observations appear without creating or confirming a payment.
- [ ] Killing and reopening the app does not duplicate observations.

## E. Operational

- [ ] CSP stays **Report-Only**. Enforcement is a separate, reviewed decision.
- [ ] Review `docs/PRODUCTION-READINESS-REPORT.md` for the blocked items.
- [ ] Confirm the production health endpoint returns `{"ok":true,"mode":"collection-only"}`.

## Out of scope for the agent

The agent did not and will not: create, revoke or rotate merchant keys, change merchant
permissions or UPI ownership status, create limited-access grants, run real-money tests,
enable CSP enforcement, deploy, roll back, or change environment settings.
