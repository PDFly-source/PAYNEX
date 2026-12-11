# PAYNEX LocalProof companion — device test checklist

**Status: NOT RUN.** LocalProof behaviour depends on a real Android device, real UPI
notifications and real background restrictions. No device is available to the agent, so no
item here may be reported as passed. Notification text is processed on the device; only the
minimised payload leaves it, and an observation is never bank confirmation.

## Prerequisites

1. Build or download `paynex-localproof-debug-apk` (artifact from the same workflow run as
   the owner app).
2. Use a scoped merchant key, never an admin token.
3. Confirm the package allowlist contains only the UPI apps under test.

## Notification access

| # | Step | Expected | Result |
| --- | --- | --- | --- |
| 1 | Install and open the app with notification access not granted | Clear prompt, no silent failure | NOT RUN |
| 2 | Grant access in Android Settings, return | State refreshes to granted without a reinstall | NOT RUN |
| 3 | Revoke access while the app is running | Observation stops immediately | NOT RUN |
| 4 | Send a payment notification from an allowlisted UPI app | One event captured, source package and observation time recorded | NOT RUN |
| 5 | Send a notification from a non-allowlisted app | No event captured | NOT RUN |

## Background drain and offline queue

| # | Step | Expected | Result |
| --- | --- | --- | --- |
| 6 | Airplane mode on, generate 3 notifications | Events queue locally, no crash | NOT RUN |
| 7 | Airplane mode off, wait for the worker | Queue drains oldest first, all 3 reach the backend | NOT RUN |
| 8 | Generate more than 100 events offline | FIFO keeps the newest 100, oldest dropped | NOT RUN |
| 9 | Reboot with a non-empty queue | Queue survives and drains after unlock | NOT RUN |
| 10 | Force-stop during drain | No duplicate rows on the backend (stable event ids) | NOT RUN |
| 11 | Throttle to 2G or inject 5xx from the Worker | Exponential backoff, then recovery, no hot loop | NOT RUN |

## Consent and revocation

| # | Step | Expected | Result |
| --- | --- | --- | --- |
| 12 | Withdraw consent with a queued backlog | Pending drain cancelled and queue cleared | NOT RUN |
| 13 | Revoke the device in the dashboard, then send a notification | Upload rejected, app shows revoked state | NOT RUN |
| 14 | Revoke while an upload is in flight | At most that one in-flight event lands, then nothing more | NOT RUN |
| 15 | Battery optimisation enabled (default) | Delay tolerated, no data corruption | NOT RUN |
| 16 | Battery optimisation exempted | Delivery more reliable, still no paid path | NOT RUN |

## Truthfulness check (must all hold)

| # | Expectation | Result |
| --- | --- | --- |
| 17 | No observation marks an order paid, activates a subscription or triggers fulfilment | NOT RUN |
| 18 | No screen claims bank verification from a notification | NOT RUN |
| 19 | `bank_verified` stays false in the backend after all of the above | NOT RUN |

## Evidence template

Record device model, Android version, UPI app and version, notification format, backend row
id per observation, and the queue size before and after each offline step. Physical results
must be attached before any row is marked passed.
