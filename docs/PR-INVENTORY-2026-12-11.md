# PR inventory and dependency map

**Audit date:** 11 December 2026
**Scope:** every open pull request in `PDFly-source/PAYNEX` (15 at audit time).
**Rule:** nothing was merged, closed, edited or labelled. This is a read-only inventory for
owner decisions.

## Inventory

`ahead` / `behind` are commit counts against `main` (`b32ab2ab6`), from the compare API.

| PR | Branch | Base | Draft | Mergeable | Ahead / behind | Files | Subject |
| --- | --- | --- | --- | --- | --- | --- | --- |
| #65 | `fix/production-gate-dispatch-only` | `main` | no | **clean** | 4 / 0 | 17 | fix(ci): make production release dispatch-only and cover 0034-0036 |
| #64 | `fix/production-gate-exact-match` | `main` | no | **clean** | 1 / 0 | 1 | fix(ci): make the production release gate match a subject prefix, not any line |
| #53 | `docs/pr-review-next-phase-20261211` | `main` | no | conflicting | 1 / 18 | 4 | docs: PR review (#50-#52), security remediation proposal, prod-vs-staging release plan |
| #43 | `docs/pay-nex-post-merge-status` | `main` | no | conflicting | 8 / 25 | 2 | docs: refresh PAYNEX handover after merged implementation stack |
| #39 | `docs/handover-audit-20261210` | `main` | no | conflicting | 17 / 29 | 2 | docs: record the verified handover audit |
| #31 | `feat/native-owner-android-app` | `main` | yes | conflicting | 11 / 44 | 9 | Add PAYNEX Native Owner Android app |
| #16 | `feature/pay-nex-10-system-foundation` | `feat/phase3-unified-checkout-byok-20261129` | yes | conflicting | 140 / — | 30 | PAYNEX V2 integration candidate |
| #15 | `feature/pay-nex-10-system-foundation` | `main` | yes | conflicting | 140 / 63 | 30 | PAYNEX 10-System Architecture Foundation |
| #13 | `feat/phase3-unified-checkout-byok-20261129` | `feat/hybrid-settlement-commission-ready-20261129` | yes | **clean** | 33 / — | 11 | Add Phase 3 unified checkout sessions and BYOK foundation |
| #12 | `feat/hybrid-settlement-commission-ready-20261129` | `main` | yes | conflicting | 67 / 63 | 26 | Add hybrid direct settlement and commission-ready controls |
| #11 | `feat/admin-auth-rebased-20261129` | `main` | yes | conflicting | 8 / 63 | 19 | Rebase PAYNEX admin authentication and merchant portal updates |
| #10 | `feat/better-auth-google-email` | `main` | yes | conflicting | 133 / 92 | 21 | Add secure PAYNEX auth, migration and legacy-matched portal UI |
| #9 | `feat/localproof-safe-device-events` | `main` | yes | conflicting | 3 / 92 | 3 | Add safe LocalProof device-event foundation |
| #7 | `feat/appdeploy-worker-bridge` | `main` | yes | conflicting | 14 / 94 | 4 | Secure AppDeploy bridge to PAYNEX Worker and D1 |
| #6 | `feat/localproof-observation-spec` | `main` | yes | conflicting | 33 / 116 | 16 | Document LocalProof observation-only security boundary |

## Dependencies and duplicates

**Release path (active).**

- **#65 depends on nothing and blocks the release.** It is the only PR that removes the
  push trigger, replaces `contains()` with an exact comparison, and adds `0034`-`0036` plus
  their schema verification to the production path. Clean, green, zero reviews.
- **#64 is superseded by #65.** Same base, same intent, one file, subject-prefix matching
  instead of dispatch-only. #65 already contains a strict superset: dispatch-only plus the
  structural checker and the migration coverage. Merging both is impossible without a
  conflict in the same file. #64 should be closed by the owner, or kept as a fallback only
  if #65 is rejected. Nothing was closed.

**Stacked feature chain (dormant).**

- **#12 -> #13 -> #16** is a real base-branch stack: #13 targets #12's branch, #16 targets
  #13's branch. #13 shows `clean` only because its base is another unmerged branch, so that
  signal means nothing against `main`. The chain cannot merge in any order other than
  #12 first.
- **#15 and #16 are the same branch name** (`feature/pay-nex-10-system-foundation`) with
  different bases, 140 commits each and the same 30 files. They are duplicates of one
  another; only one can be meaningful. #15 targets `main`, #16 targets #13's branch, which
  makes #16 the one consistent with the stack.
- All of #12, #15, #16 are 63 or more commits behind `main`, so any of them would need a
  rebase before the mergeability signal is meaningful.

**Auth cluster (dormant, overlapping).**

- **#10, #11 and #12 all touch admin/merchant auth.** #10 is 133 commits ahead and 92
  behind, #11 is a rebase of the same work, #12 carries the settlement layer. The auth work
  they describe is already partly on `main` (Better Auth core, admin secret-key login,
  admin sessions), so these three need a fresh diff review against `main` before any
  decision. No evidence in this pass establishes which is current.

**LocalProof cluster (dormant).**

- **#6** is the observation-only specification, **#9** the safe device-event foundation,
  **#31** the native Android app. #31 is 44 commits behind `main`; #9 is 92 behind. The
  LocalProof observation schema they rely on (`0028`) is already on `main` and applied in
  production, so these three are documentation and client work on top of an existing
  backend.

**Documentation cluster (dormant, conflicting).**

- **#53, #43, #39** are documentation refreshes from 10-11 December, each conflicting with
  `main` because later documentation merges landed on the same files. Their content is
  largely superseded by the documents on `main` today
  (`PAYNEX-HANDOVER.md`, `PAYNEX-LATEST-WORK.md`, `PRODUCTION-READINESS-REPORT.md`).
  Merging them would regress the handover to an earlier state. Recommendation for the owner:
  close them, or cherry-pick anything unique. Nothing was closed.

## What the owner has to decide

1. **#65**: merge, or request changes. It is the release blocker.
2. **#64**: close as superseded, or keep as a fallback.
3. **#12/#13/#16** stack: keep or close. If kept, #12 must be rebased on `main` first.
4. **#15 vs #16**: choose one branch name, close the other.
5. **#10/#11/#12** auth cluster: pick one, close the rest after a diff review.
6. **#6/#9/#31** LocalProof cluster: keep as a roadmap or close.
7. **#39/#43/#53** documentation: close as superseded, or cherry-pick.

None of these decisions were taken by the agent, and no branch, label, comment or state was
changed.
