# Native owner workspace: 60-route coverage matrix
**Last verified commit:** `feat/native-workspace-60-compose-20261213` (branch head at time of writing)
**Date:** 13 December 2026
**Source of truth:** `dashboard/workspace.html` module registry (52 approved design modules + 8 added modules).
**Verification:** `WorkspaceCatalogTest` asserts 60 unique routes, the exact id list, a screen for every route, and the explicit backend gaps. CI task `:ownerApp:testDebugUnitTest`.

## Architecture
| Layer | Implementation |
| --- | --- |
| UI | Jetpack Compose + Material 3, PAYNEX palette (`ui/PaynexTheme.kt`) |
| Navigation | Navigation Compose, one destination per workspace route |
| State | `WorkspaceViewModel` (StateFlow) + repository, lifecycle aware |
| Auth | Worker native endpoints: google-nonce, google-login, admin-key-login, refresh, logout, session |
| Token storage | Rotating refresh token only, AES-256-GCM key in Android Keystore |
| Networking | HttpURLConnection, bearer access token, one transparent refresh on 401 |
| WebView | none (CI guard greps the sources) |

## Route matrix
| # | Route id | Screen | Category | Native implementation | Backend | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `overview` | Overview | Owner | OVERVIEW | `/api/admin/overview` | API-connected |
| 2 | `owner-dashboard` | Owner Dashboard | Owner | OVERVIEW | `/api/admin/overview` | API-connected |
| 3 | `admin-control` | Admin Control Center | Owner | KV | `/api/admin/commercial-settings` | API-connected |
| 4 | `merchant-management` | Merchant Management | Owner | MERCHANTS | `/api/admin/merchants` | API-connected |
| 5 | `merchant-workspace` | Merchant Workspace | Merchant | NativeScreen.MERCHANT_WORKSPACE | `— (native screen)` | API-connected (merchant key) |
| 6 | `merchant-overview` | Merchant Overview | Merchant | MERCHANTS | `/api/admin/merchants` | API-connected |
| 7 | `merchant-profile` | Merchant Profile | Merchant | MERCHANTS | `/api/admin/merchants` | API-connected |
| 8 | `merchant-payment-methods` | Merchant Payment Methods | Merchant | NativeScreen.MERCHANT_PAYMENT_METHODS | `— (native screen)` | API-connected (merchant key) |
| 9 | `products-services` | Products & Services | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 10 | `customers` | Customers | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 11 | `discounts` | Discounts & Coupons | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 12 | `checkout-studio` | Checkout Studio | Merchant | NativeScreen.CHECKOUT_STUDIO | `— (native screen)` | API-connected (merchant key) |
| 13 | `team-access` | Team & Access | Merchant | MERCHANTS | `/api/admin/merchants` | API-connected |
| 14 | `bank-reconciliation` | Bank Reconciliation | Merchant | TABLE | `/api/admin/reconciliation` | API-connected |
| 15 | `issues-support` | Issues & Support | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 16 | `receipts-tax` | Receipts & Tax Details | Merchant | TABLE | `/api/admin/billing/invoices` | API-connected |
| 17 | `merchant-integrations` | Merchant Integrations | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 18 | `merchant-onboarding` | Merchant Onboarding & Readiness | Merchant | TABLE | `/api/admin/mode-onboarding` | API-connected |
| 19 | `support-inbox` | Customer Support Inbox | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 20 | `storefront-branding` | Storefront & Checkout Branding | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 21 | `upi-collection` | UPI Collection | Collect | NativeScreen.UPI_COLLECTION | `— (native screen)` | API-connected (merchant key) |
| 22 | `payment-links` | Payment Links | Collect | NativeScreen.PAYMENT_LINKS | `— (native screen)` | API-connected (merchant key) |
| 23 | `invoices` | Invoices | Collect | TABLE | `/api/admin/billing/invoices` | API-connected |
| 24 | `collection-config` | Collection Configuration | Collect | TABLE | `/api/admin/mode-onboarding` | API-connected |
| 25 | `qr-upi-intent` | QR & UPI Intent | Collect | NativeScreen.QR_UPI_INTENT | `— (native screen)` | API-connected (merchant key) |
| 26 | `transactions` | Transactions | Payments | COMPOSITE | `/api/v1/payment-attempts` | API-connected |
| 27 | `orders` | Orders | Payments | COMPOSITE | `/api/v1/orders` | API-connected |
| 28 | `refund-workflows` | Refund Workflows | Payments | TABLE | `/api/admin/refunds` | API-connected |
| 29 | `api-management` | API Management | Developer | MERCHANTS | `/api/admin/merchants` | API-connected |
| 30 | `developer-workspace` | Developer Workspace | Developer | NativeScreen.DEVELOPER_WORKSPACE | `— (native screen)` | API-connected (merchant key) |
| 31 | `webhook-management` | Webhook Management | Developer | CRUD | `/api/admin/premium` | API-connected |
| 32 | `webhook-delivery` | Webhook Delivery Center | Developer | CRUD | `/api/admin/premium` | API-connected |
| 33 | `api-logs` | API Logs & Diagnostics | Developer | ACTIVITY | `/api/admin/health` | API-connected |
| 34 | `localproof` | LocalProof | Trust & Verification | TABLE | `/api/admin/verification-attempts` | API-connected |
| 35 | `reconciliation` | Reconciliation | Trust & Verification | TABLE | `/api/admin/reconciliation` | API-connected |
| 36 | `payment-verification` | Payment Verification | Trust & Verification | TABLE | `/api/admin/verification-attempts` | API-connected |
| 37 | `disputes-evidence` | Payment Disputes & Evidence | Trust & Verification | CRUD | `/api/admin/premium` | API-connected |
| 38 | `device-fleet` | Device Fleet & LocalProof Health | Trust & Verification | CRUD | `/api/admin/premium` | API-connected |
| 39 | `security-audit` | Security & Audit | Security | TABLE | `/api/admin/audit` | API-connected |
| 40 | `session-management` | Session Management | Security | TABLE | `/api/admin/sessions` | API-connected |
| 41 | `device-security` | Device & Security Controls | Security | MERCHANTS | `/api/admin/merchants` | API-connected |
| 42 | `activity-history` | Activity & Audit History | Security | TABLE | `/api/admin/audit` | API-connected |
| 43 | `risk-fraud-rules` | Risk & Fraud Rules | Security | TABLE | `/api/admin/risk-flags` | API-connected |
| 44 | `reports` | Reports | Insights | CHART | `/api/v1/analytics` | API-connected |
| 45 | `data-export` | Data Export | Insights | COMPOSITE | `—` | BACKEND GAP (explicit) |
| 46 | `settings` | Settings | Platform | KV | `/api/admin/commercial-settings` | API-connected |
| 47 | `notifications` | Notifications | Platform | ACTIVITY | `—` | BACKEND GAP (explicit) |
| 48 | `system-health` | System Health | Platform | KV | `/api/admin/health` | API-connected |
| 49 | `backup-restore` | Data Backup & Restore | Platform | COMPOSITE | `—` | BACKEND GAP (explicit) |
| 50 | `release-controls` | Release & Feature Controls | Platform | COMPOSITE | `—` | BACKEND GAP (explicit) |
| 51 | `billing-subscriptions` | Billing & Subscriptions | Business | TABLE | `/api/admin/billing/invoices` | API-connected |
| 52 | `pricing-plan-builder` | Pricing & Plan Builder | Business | KV | `/api/admin/commercial-settings` | API-connected |
| 53 | `settlement-payouts` | Settlement & Payout Tracker | Payments | COMPOSITE | `/api/admin/reconciliation` | API-connected |
| 54 | `upi-mandates` | UPI Mandate & Autopay | Collect | CRUD | `/api/admin/premium` | API-connected |
| 55 | `payment-recovery` | Payment Recovery & Reminders | Collect | COMPOSITE | `—` | BACKEND GAP (explicit) |
| 56 | `fraud-queue` | Fraud Review Queue | Security | TABLE | `/api/admin/risk-flags` | API-connected |
| 57 | `kyc-vault` | Compliance & KYC Vault | Security | TABLE | `/api/admin/kyc-documents` | API-connected |
| 58 | `multi-store` | Multi-Store & Branch Manager | Merchant | MERCHANTS | `/api/admin/merchants` | API-connected |
| 59 | `loyalty-rewards` | Customer Loyalty & Rewards | Merchant | CRUD | `/api/admin/premium` | API-connected |
| 60 | `tax-insights` | Tax & Financial Insights | Insights | COMPOSITE | `/api/admin/billing/invoices` | API-connected |

## Backend gaps (explicit, not fabricated)
These five modules have no admin endpoint in the current Worker. The screen states that plainly instead of showing invented numbers:
- `data-export` (Data Export)
- `notifications` (Notifications)
- `backup-restore` (Data Backup & Restore)
- `release-controls` (Release & Feature Controls)
- `payment-recovery` (Payment Recovery & Reminders)

## Auth contract used
| Step | Endpoint | Notes |
| --- | --- | --- |
| 1 | `POST /api/native/owner/google-nonce` | 300 s single-use nonce |
| 2 | `POST /api/native/owner/google-login` | id_token + nonce verified Worker-side; GOOGLE_CLIENT_SECRET never leaves the Worker |
| 2 | `POST /api/native/owner/admin-key-login` | Admin Key posted once, never stored on device |
| 3 | `POST /api/native/owner/refresh` | rotating refresh token |
| 4 | `POST /api/native/owner/logout` | revokes the session Worker-side |
| 5 | `GET /api/native/owner/session` | session check |

Merchant API keys stay merchant-scoped: the merchant modules call `/api/v1/*` with the operator's own merchant key and never receive owner/admin capability.
