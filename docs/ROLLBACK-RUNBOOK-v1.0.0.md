# PAYNEX 1.0.0 — Rollback Runbook

Rollback is prepared, not executed. Nothing here has been run against production.

## 1. Android APK

- The APK is distributed as a GitHub Actions artefact
  (`paynex-owner-release-apk-v1.0.0`, 90-day retention), not through Play Store.
- To roll back: stop distributing the new artefact and re-issue the previous known-good
  artefact. Recorded checksums live in `docs/RELEASE-READINESS-2026-12-14.md`.
- Because the app stores no server state, an APK rollback needs no data migration.
  Sessions are revocable server-side (see §3), so a compromised build can be cut off
  without uninstalling anything.

## 2. Worker

```bash
# current version and previous version ids
npx wrangler deployments list --name paynex-api
# roll back to the previous deployment
npx wrangler rollback <previous-version-id> --name paynex-api
```

Only the repository owner may run this. It requires a Cloudflare credential with
Workers deploy rights; no such credential is used or stored by this repository's
automation without the owner's explicit release approval.

## 3. Sessions and devices

```bash
# revoke every admin session
curl -X POST https://paynex-api.sbn50088.workers.dev/api/admin/sessions/revoke-all \
  -H "Authorization: Bearer <owner access token>"
```

LocalProof devices can be revoked per device from the Device Fleet screen
(`POST /api/admin/premium/devices/<id>/revoke`).

## 4. Database

- Migrations `0009`–`0038` are additive and forward-only. There is no down migration.
- Before any production release: export a D1 backup and verify it restores into a
  disposable database.
- A migration rollback means restoring the pre-release export. That is a destructive
  operation and requires the owner's explicit decision; it is not part of the automated
  pipeline.

## 5. Website

GitHub Pages serves the public site from the default branch. Revert the site commit and
push; Pages redeploys automatically. The `/workspace` console is served by the Worker,
so its rollback is covered by §2.

## 6. Verification after any rollback

1. `GET /health` returns `{"ok":true,"mode":"collection-only"}`.
2. `GET /api/config` returns the expected auth configuration.
3. Owner login works and `/api/admin/overview` returns data.
4. Payment checkout still reaches `pending` and does not report `confirmed`.
5. LocalProof devices can still enroll and drain observations.
