# PAYNEX guarded production release — 2026-11-30

This release deploys the merged merchant onboarding backfill (migration 0027) and the current PAYNEX Worker/dashboard assets through the guarded production workflow.

## Release scope
- Apply additive Mode A/B/C onboarding profile backfill.
- Preserve the existing OxigenDev merchant record and its declared personal UPI ID.
- Keep UPI ownership review pending; do not grant automatic ownership approval.
- Deploy the Worker and dashboard only after the workflow's syntax checks, full regression suite, required-secret checks, and D1 backup step pass.
- Verify the production health endpoint after deployment.

## Founder-first account policy
PAYNEX Founder/Super Admin and the founder's own OxigenDev merchant workspace are separate permission scopes linked to the same authenticated owner account. Founder privileges must not be inferred from merchant status, and merchant collection permissions must not be granted until the applicable UPI ownership and risk checks are complete.

## Payment collection safety
The collection-only architecture remains in force. A personal UPI profile can be used as a declared destination for eligible direct-UPI flows only after ownership verification and any required policy review. This release does not fabricate bank confirmation, mark UPI as verified, enable an unapproved payment gateway, or authorize settlement custody by PAYNEX.
