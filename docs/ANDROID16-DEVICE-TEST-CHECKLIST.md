# Android 16 physical-device test checklist (Native Owner app)

**Status: NOT TESTED.** No physical device is available to the agent. Every row below must be
executed by the owner and recorded with a screenshot or screen recording before the app is
called accepted. Expected results are written so a failure is unambiguous.

## Preparation

1. Install the debug APK from artifact `16600255881` (run `48935411289`) with
   `adb install -r ownerApp-debug.apk`.
   Expected: installs, package `com.paynex.owner`, versionName `0.4.0`, versionCode `4`.
2. Grant no permissions manually. Expected: app launches without requesting any runtime
   permission; only `INTERNET` is declared.

## Authentication

3. Launch cold. Expected: splash then sign-in screen, no crash, no blank screen.
4. Tap "Continue with Google" and choose the authorised owner account.
   Expected: returns to the dashboard, header shows the owner email, no error toast.
   If `native_sessions_not_provisioned` appears, migration 0037 is not applied: expected
   until the owner approves it.
5. Sign in with a Google account that is not the `ADMIN_EMAIL` allowlist.
   Expected: rejected with an authorisation message, no session created, no dashboard.
6. Admin-key login with a wrong key. Expected: 401 message, no session, no key echoed on screen.
7. Admin-key login with the correct key. Expected: dashboard loads; the key is never shown
   again and never appears in logcat.
8. Kill the app and relaunch. Expected: session restored from Keystore without re-login.
9. Leave the app idle past the access-token lifetime, then open a module.
   Expected: silent refresh, no visible error; a revoked refresh token forces sign-in.
10. Sign out. Expected: returns to sign-in, tokens cleared, and the same token no longer
    works if replayed.

## Modules

11. Overview. Expected: totals match the Worker; a zero state shows an em dash, never a fake number.
12. Collect. Expected: eligibility line states that personal UPI is private testing only when
    `public_collection_eligible` is false; QR renders; UPI intent opens an installed UPI app.
13. Transactions and Orders. Expected: real rows or an explicit empty state.
14. Links. Expected: creating below ₹1.00 or above ₹10,00,000.00 is refused locally with a
    clear message; a valid amount creates the link.
15. Invoices, API Keys, LocalProof, Reconcile, Refunds, Reports, Security, Settings, Merchants,
    Admin. Expected for each: real data or an explicit empty state, no dead buttons.
16. Merchant key used where an admin route is required. Expected: refused server-side.

## Android 16 specifics

17. Background for 30 minutes, then return. Expected: no crash, session intact.
18. Airplane mode, open a module. Expected: offline message, no spinner forever; reconnect and
    retry succeeds.
19. Large font and display size at maximum. Expected: no clipped labels, no overlapping cards.
20. TalkBack on: navigate the whole app. Expected: every control announced, focus order logical.
21. Back gesture from every screen. Expected: returns to the previous screen, never exits mid-flow.
22. Rotation and split screen. Expected: state preserved, no duplicate requests.

## Recording

For each numbered item record PASS or FAIL, the device model, the Android build, and the time.
Any FAIL needs the exact on-screen text and a logcat excerpt.
