# Repository and production environment protection

**Applied:** 11 December 2026, through the GitHub REST API with the owner's own `admin`
token on `PDFly-source/PAYNEX`.
**Status:** partial by design. Everything that can be set without inventing a second
account is set. The one gap that remains needs a real second reviewer, and no fake or
unknown account was created.

## 1. What is now enforced on `main`

Verified by `GET /repos/PDFly-source/PAYNEX/branches/main/protection` after the change:

| Setting | Value |
| --- | --- |
| Pull request required | yes |
| Required approving reviews | 0 (a second account does not exist, so no review count is required) |
| Dismiss stale reviews on new commits | yes |
| Required status checks | `worker-tests`, `android-debug-apk` |
| Status checks must be up to date before merge | no (`strict: false`, so a green branch is not forced to rebase on every merge) |
| Enforce for administrators | **yes** |
| Force pushes | blocked |
| Branch deletion | blocked |
| Required conversation resolution | yes |
| Required signatures / linear history | off (the project squash-merges and does not sign) |

Consequences, stated plainly:

- `main` can no longer be pushed to directly, by anyone, including the owner. Every change
  lands through a pull request whose `worker-tests` and `android-debug-apk` checks pass.
- `android-debug-apk` is part of `worker-tests.yml`, so both required checks always run for
  a pull request to `main`. No path filter can leave a required check permanently pending.
- `deploy` and `build` are deliberately **not** required: `build` only runs for `docs/**`
  changes, so requiring it would block unrelated pull requests forever.
- If a workflow is broken and a hotfix is urgent, an administrator can temporarily disable
  the rule in Settings -> Branches, merge, and re-enable it. That action is visible in the
  audit log; there is no silent bypass.

## 2. What is now enforced on the `production` environment

Verified by `GET /repos/PDFly-source/PAYNEX/environments`:

| Setting | Value |
| --- | --- |
| Wait timer | 5 minutes |
| Deployment branch policy | custom, `main` only |
| Protected branches | not used (the custom policy names `main` explicitly) |
| Required reviewers | **not set** — see section 3 |
| Prevent self-review | not applicable without reviewers |

The 5 minute wait exists so an unintended dispatch can be cancelled before any step runs.
It is not an approval: the workflow's own gate still requires `workflow_dispatch` on
`refs/heads/main`, the exact input `release_confirmation == DEPLOY-PRODUCTION`, and
`google_oauth_redirect_ready == true`. None of that was weakened or moved.

## 3. The one setting that needs a second person

GitHub does not allow a deployment's triggering actor to approve their own deployment.
With a single collaborator (`PDFly-source`) and no second trusted account, adding "required
reviewers" would either block every release permanently or require a fake account. Neither
is acceptable, so it was not done.

**Owner action required, exactly once:**

1. Add one real, trusted person as a collaborator with `write` (or create a second trusted
   account you control).
2. In Settings -> Environments -> `production` -> Required reviewers, add that account.
3. Tick **Prevent self-review**.
4. Tell the agent, and the setting will be verified read-only.

Until then the compensating controls are: the dispatch-only exact-phrase gate, the 5 minute
wait timer, the `main`-only deployment branch policy, branch protection with required
checks on `main`, and the fact that no secret rotation or production write happens without
a separate approval.

## 4. Other hardening applied

| Item | State |
| --- | --- |
| Secret scanning | enabled (was already on) |
| Secret scanning push protection | enabled (was already on) |
| Dependabot alerts | enabled |
| Dependabot security updates | enabled |
| `CODEOWNERS` | added, `* @PDFly-source` — documents ownership; it becomes enforceable the moment a review count above 0 is set |
| Repository rulesets | none; classic branch protection is used because it is what the API can set without a second account |

## 5. What still cannot be set through the connected API

- Required reviewers on `production` (needs a second account, section 3).
- Prevent-self-review (needs reviewers first).
- Google Cloud Console OAuth redirect registration (outside GitHub and Cloudflare).
- Cloudflare account-level access policies (the token in use is account-scoped to Workers
  and D1; Access/Audit Logpush are not configured and are not needed for the current scope).

## 6. Verification commands

```bash
# branch protection
curl -s -H "Authorization: Bearer $GITHUB_ACCESS_TOKEN" \
  https://api.github.com/repos/PDFly-source/PAYNEX/branches/main/protection

# environment protection rules
curl -s -H "Authorization: Bearer $GITHUB_ACCESS_TOKEN" \
  https://api.github.com/repos/PDFly-source/PAYNEX/environments

# allowed deployment branches for production
curl -s -H "Authorization: Bearer $GITHUB_ACCESS_TOKEN" \
  https://api.github.com/repos/PDFly-source/PAYNEX/environments/production/deployment-branch-policies
```
