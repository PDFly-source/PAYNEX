# Signed release APK — key setup

The release APK must never be signed with the Android debug key. CI signs it with a
dedicated PAYNEX release key that exists only as encrypted repository secrets.

## Required repository secrets

Add these under **Settings → Secrets and variables → Actions → New repository secret**
for `PDFly-source/PAYNEX`:

| Secret | Value |
|---|---|
| `PAYNEX_RELEASE_KEYSTORE_B64` | base64 of the release keystore (`.p12`) |
| `PAYNEX_RELEASE_KEYSTORE_PASSWORD` | keystore password |
| `PAYNEX_RELEASE_KEY_ALIAS` | `paynex-release` |
| `PAYNEX_RELEASE_KEY_PASSWORD` | key password (same as the keystore password for PKCS#12) |

Without `PAYNEX_RELEASE_KEYSTORE_B64` the `PAYNEX Signed Release APK` workflow fails
fast on purpose instead of producing an unsigned or debug-signed artefact.

## How CI uses it

1. `PAYNEX_RELEASE_KEYSTORE_B64` is decoded into `$RUNNER_TEMP/paynex-release.p12`
   with `umask 077`.
2. Gradle reads `PAYNEX_RELEASE_KEYSTORE_FILE`, `PAYNEX_RELEASE_KEYSTORE_PASSWORD`,
   `PAYNEX_RELEASE_KEY_ALIAS` and `PAYNEX_RELEASE_KEY_PASSWORD` from the environment
   (`android/ownerApp/build.gradle.kts`). If the file is absent the release build stays
   unsigned rather than falling back to the debug key.
3. `apksigner verify --print-certs` must pass, the certificate must not be the Android
   debug key, and the manifest must show `com.paynex.owner` versionCode 8 versionName
   1.0.0, not debuggable.
4. The job asserts the unified contents (Owner workspace + LocalProof activity and
   listener), exactly one `LAUNCHER` intent, and no nested APK.
5. The decoded keystore is deleted at the end of the job.

## Key custody

The keystore is a long-lived asset. Store the backup offline. If the key is lost, an
installed app can never be updated in place: it would have to be published under a new
application id. Rotate the key only before the first Play Store upload.
