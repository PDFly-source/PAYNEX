# PAYNEX Owner Android — device QA checklist

**Status: NOT RUN.** No physical Android device is available to the agent. Every row below
starts unchecked, and no result may be reported as passed without a device observation.

## Install

1. Download artifact `paynex-native-owner-debug-apk` from
   https://github.com/PDFly-source/PAYNEX/actions/workflows/native-owner-android.yml
   (verified build: run `48828808698`, id `16546247749`, valid until 2026-12-25).
2. `adb install -r ownerApp-debug.apk` or sideload with "install unknown apps" allowed.
3. Confirm the launcher icon is the lime P mark on dark, and launch shows no white flash.

## Session and credential handling

| # | Step | Expected | Result |
| --- | --- | --- | --- |
| 1 | Launch with the default Worker URL and no key | Connect is refused, no network call | NOT RUN |
| 2 | Enter `http://` URL | "HTTPS Worker URL required" | NOT RUN |
| 3 | Enter a wrong key | Honest "Unauthorised" message, no invented data | NOT RUN |
| 4 | Enter a valid scoped merchant key | Overview loads live counts | NOT RUN |
| 5 | Force-stop and relaunch within 12 hours | Workspace opens without re-entering the key | NOT RUN |
| 6 | Set the device clock forward 13 hours, relaunch | "Owner session expired", key cleared, sign-in shown | NOT RUN |
| 7 | Sign out | Key removed, sign-in shown, relaunch requires the key again | NOT RUN |
| 8 | Inspect `adb shell run-as com.paynex.owner ls shared_prefs` | Only ciphertext, no plaintext key | NOT RUN |

## Collect and payment links

| # | Step | Expected | Result |
| --- | --- | --- | --- |
| 9 | Open Collect | Eligibility line says "Not eligible for public collection: personal UPI is private testing only" | NOT RUN |
| 10 | Save the receiving UPI | Saved, and the backend resets ownership verification | NOT RUN |
| 11 | Enter ₹500, generate QR | QR renders; scanning from a second device shows ₹500.00 and the payee | NOT RUN |
| 12 | Tap generate with a UPI app installed | UPI chooser opens with the same amount | NOT RUN |
| 13 | Create a link at ₹1.00 and ₹500.00 | Link created, `url`/`id` shown | NOT RUN |
| 14 | Create a link at ₹0.50 | Refused locally: "Payment links start at ₹1.00" | NOT RUN |
| 15 | Create a link at ₹20,00,000 | Refused locally: "Payment links are capped at ₹10,00,000.00" | NOT RUN |

## Resilience

| # | Step | Expected | Result |
| --- | --- | --- | --- |
| 16 | Rotate on every screen | Layout stays usable, no crash | NOT RUN |
| 17 | Enable airplane mode, open Transactions | Readable failure, no fabricated rows | NOT RUN |
| 18 | Background 10 minutes, resume | No crash, data refreshes on action | NOT RUN |
| 19 | Developer options: "Don't keep activities", navigate | State survives or recovers cleanly | NOT RUN |
| 20 | TalkBack on: login, nav row, Collect | Labels readable, controls reachable | NOT RUN |

## Record

For each failure attach the screen, the Android version, the device model and the Worker
response if visible. Android 16 (API 36) is **not** covered by any build here; the APK targets
API 35 and that gap is recorded in `docs/NATIVE-OWNER-ANDROID-STATUS.md`.
