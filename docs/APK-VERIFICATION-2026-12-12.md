# APK release candidate verification

**Date:** 12 December 2026
**Artifact:** `paynex-all-in-one-debug-apk-api36`, id `16600255881`, workflow run `48935411289`
**Expiry:** 26 December 2026

## What was actually checked

The artifact was downloaded from the GitHub API and opened locally. This is inspection of the file, not
installation on a device.

| Check | Result | Evidence |
| --- | --- | --- |
| Artifact downloadable | PASS | 5,218,390 byte zip retrieved |
| APK present | PASS | `ownerApp-debug.apk`, 5,739,292 bytes |
| Archive integrity | PASS | 560 entries listed, 4 dex files |
| Package name | PASS | `com.paynex.owner` present in dex strings, matching `applicationId` |
| Label | PASS | `PAYNEX Owner` present |
| Version | PASS (source) | `versionCode 4`, `versionName 0.4.0` in `android/ownerApp/build.gradle.kts` |
| Secret leak scan | PASS | 0 matches for `GOCSPX-`, `BEGIN PRIVATE KEY`, `GOOGLE_CLIENT_SECRET`, `ADMIN_ACCESS_KEY`, `BETTER_AUTH_SECRET`, `WEBHOOK_ENCRYPTION_KEY` across all dex files |
| Client ID not baked in | PASS | 0 occurrences of `apps.googleusercontent.com`; the ID is fetched from `/api/config` at runtime |
| Compile and package | PASS | `build-unified-apk` green on `2f8096d` |
| Install and startup | NOT TESTED | needs a device |
| Runtime module behaviour | NOT TESTED | needs a device |

## Limits of this verification

No `aapt` or Android SDK is available here, so the binary manifest was not decoded; package and version above come
from dex strings and the Gradle source respectively. Nothing here proves the app launches, renders, or completes a
sign-in.
