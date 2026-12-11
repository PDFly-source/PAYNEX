# PAYNEX Premium All-in-One Native App — Product Scope

**Status:** Product scope / implementation backlog. Features in this document are planned unless independently marked implemented in the Android status report.
**Target:** One native Android application, one navigation shell, one PAYNEX-owned session system.
**Design reference:** https://www.figma.com/design/xT4fFifJV67L3gDCGSi0Ot

## Product positioning

PAYNEX should feel like a premium fintech operations platform, not a basic UPI launcher or a collection of disconnected screens. The app serves the platform Owner, authorised administrators and merchant workspaces while keeping credentials, permissions, payment evidence and financial records strictly separated.

## A. Existing core modules to unify

1. Owner Dashboard
2. Admin Control Center
3. Merchant Workspace
4. UPI Collection (QR, UPI Intent, payment links)
5. Transactions, Orders and Invoices
6. Payment Links
7. API Management
8. LocalProof device observation
9. Reconciliation and Refund workflows
10. Security and Audit
11. Settings

All modules must use the same native app shell, but data access must remain role- and scope-aware.

## B. Additional premium modules

### 12. Command Center and Global Search
- Search transactions, orders, merchants, customers, payment links, invoices, API keys (metadata only), devices and audit events.
- Quick actions: create payment link, view transaction, open merchant, start reconciliation, inspect device.
- Recent items, pinned shortcuts and keyboard/search accessibility.
- Results must be permission-filtered on the server; search must never leak other merchants' data.

### 13. Notification and Activity Inbox
- In-app activity timeline for payment-state changes, pending approvals, reconciliation exceptions, device alerts, webhook failures and security events.
- Read/unread, category filters, quiet hours and per-event preferences.
- Push notifications only with user consent and minimal sensitive content.
- Never describe an unverified LocalProof observation as a successful payment.

### 14. Customer CRM
- Customer profiles based on merchant-scoped records, contact details only when legitimately supplied.
- Order and invoice history, customer notes, tags and communication preferences.
- Duplicate detection and merge with audit trail.
- Data export/deletion workflows and retention controls.
- No scraping contacts or uploading address books by default.

### 15. Products, Services and Catalog
- Merchant-scoped product/service catalogue, SKU, description, price, tax category and active status.
- Build payment links and invoices from catalogue items.
- Stock tracking can be an optional lightweight module; do not imply a full ERP.
- Currency and tax calculations must be explicit and tested; no hidden fee assumptions.

### 16. Subscriptions and Recurring Billing
- Plans with editable INR pricing, billing interval, trial policy and cancellation rules.
- Subscription lifecycle, renewal schedule, failed-payment reminders and customer-visible status.
- Payment collection must use permitted payment rails/adapters; never claim automatic recurring UPI mandate capability without the required provider/NPCI approval.
- No subscription is activated solely from notification, screenshot, UTR or an unverified observation.

### 17. Team, Roles and Approval Workflow
- Owner-controlled team invitations and role templates (read-only, support, finance, operations, developer).
- Granular scopes for transaction view, refunds, merchant onboarding, API management and settings.
- Optional maker-checker approval for high-impact changes, refunds and key rotation.
- Session/device revocation and complete audit trail.
- Owner remains the only principal able to grant or revoke top-level Owner privileges.

### 18. Disputes and Evidence Cases
- Case timeline, linked order/transaction, payer-provided UTR and uploaded evidence.
- Internal notes, status, assigned reviewer and resolution reason.
- Clear labels: customer-provided, device-observed, provider-confirmed, bank-verified.
- Evidence does not itself establish settlement or bank confirmation.

### 19. Webhooks and Developer Center
- Endpoint registration, event subscriptions, signing-secret rotation and delivery status.
- Webhook delivery history, retry schedule, response codes and safe replay of non-financial events.
- API documentation, copyable examples, API version status, sandbox credentials and test events.
- Secrets shown once, stored hashed/encrypted server-side where appropriate, redacted in logs.
- Idempotency-key guidance and rate-limit visibility.

### 20. Reports and Export Studio
- Daily/weekly/monthly collection summaries, transaction status breakdown, refunds, fees (only where actually charged), reconciliation exceptions and subscription reports.
- Date range, merchant, status and payment-method filters.
- CSV/PDF export with role checks and audit events.
- Clearly separate gross observed, pending, confirmed and bank-verified totals. Do not aggregate them into one misleading "revenue" number.

### 21. Reconciliation Workbench
- Match internal order/payment records to trusted provider/bank statement imports where available.
- Exception buckets: missing reference, amount mismatch, duplicate, late observation, refund mismatch and unresolved.
- Manual review, notes, evidence and exportable reconciliation report.
- UTR/notification/local observation remains an unverified hint unless matched to a trusted source.

### 22. Device and Session Center
- Active sessions, enrolled LocalProof devices, last-seen, app version, revoke action and security status.
- Android notification access consent status and battery/background diagnostics.
- Device enrollment uses per-device cryptographic keys; private keys remain in Android Keystore.
- Show exactly what data LocalProof observes and sends; pause/revoke at any time.

### 23. Health and Diagnostics Center
- API connectivity, Worker health, database reachability, queue depth, webhook failures and last successful sync.
- Local diagnostics bundle with secrets, tokens, notification contents and personal data redacted.
- Copy support ID and export a safe diagnostic report.
- Never expose infrastructure secrets or raw stack traces to ordinary merchant users.

### 24. Backup, Restore and Data Portability
- Export owner-configured preferences and permitted reports.
- Backup metadata and schema version; validate integrity before restore.
- Never export raw Admin Key, API secrets, session tokens or Android private keys.
- Recovery must not silently restore revoked credentials or re-enable revoked devices.

### 25. Appearance, Accessibility and Personalisation
- Dark premium theme by default; optional light theme and system-follow mode.
- Adjustable text size, reduced motion, high contrast and TalkBack labels.
- Dashboard widget ordering, pinned actions, compact/comfortable density.
- Locale-ready English, Hindi and Assamese strings; currency formatting in INR.
- Respect Android edge-to-edge, dynamic insets, gesture navigation and large-screen layouts.

### 26. Help and Support Center
- Guided setup checklist, searchable help, security tips and troubleshooting.
- In-app issue report with explicit consent and redacted diagnostics.
- Release notes and app/backend compatibility status.
- Never request users to paste passwords, Admin Keys, API secrets or OTPs into support.

## C. Premium interaction and design system

- Deep forest / graphite surfaces with restrained electric-lime accent; Manrope or a comparable legible typeface.
- Consistent spacing, rounded cards, subtle borders, clear hierarchy and purposeful motion.
- Bottom navigation for primary areas; contextual secondary navigation; no overcrowded mega-menu.
- A dashboard with configurable summary cards, pending approvals and recent activity.
- Skeleton loading, empty states, retry states, offline banners and clear success/error feedback.
- Charts must show date range, currency, units and data freshness. Avoid decorative or misleading metrics.
- Haptics only for meaningful actions and always respect system settings.
- Every destructive action requires confirmation; high-risk actions can require re-authentication and maker-checker approval.
- No fake charts, hard-coded production balances or demo data presented as live.

## D. Authentication and authorisation

The detailed contract is in `docs/NATIVE-OWNER-AUTH-DESIGN.md`:
- Native Google Auth, no browser OAuth redirect UX.
- Separate Admin Key Auth.
- PAYNEX-issued short-lived session, refresh rotation, replay rejection, logout and device revocation.
- Merchant API keys remain merchant-scoped and cannot access Owner/Admin.
- Server-side authorisation on every privileged request; audit every sensitive mutation.

## E. Financial and regulatory boundaries

- PAYNEX is an orchestration, records and reconciliation layer in the current phase; it does not hold, pool or settle customer funds.
- Direct merchant UPI QR/Intent does not guarantee payment completion.
- LocalProof is an observation channel, not a bank feed or settlement authority.
- Payment states must remain distinct: pending, observed, merchant/customer claimed, provider-confirmed and bank-verified. Only a trusted source may set bank_verified.
- Refund UI may create and track a request; actual money movement requires an authorised provider/bank rail and confirmed result.
- PA/PSP/TPAP, escrow, settlement, UPI autopay mandates and other regulated capabilities remain locked until the relevant approvals and integrations exist.
- Personal UPI use must follow applicable bank, NPCI and provider terms; do not imply that personal accounts are universally approved for commercial collection.

## F. Delivery priority

### P0 — secure single-app foundation
- Merge Owner and LocalProof into one app module and one installable APK.
- Implement native Google Auth and Admin Key Auth.
- Implement PAYNEX session lifecycle, role/scope checks and audit.
- Preserve LocalProof consent, Keystore identity, signed observations, encrypted offline queue and retry.
- Build/test one combined API 36 debug APK.

### P1 — operational completeness
- Complete dashboard, collection, transactions, orders, invoices, payment links, merchants, refunds, reconciliation, API management, device/session center and settings.
- Add notification inbox, command search, health diagnostics and reports.
- Add role-based access and approval workflow.

### P2 — premium business platform
- Customer CRM, product catalogue, subscriptions, disputes/evidence, webhook developer center, export/backup, advanced dashboard customisation and localisation.
- Implement only where backend data contracts, privacy, tests and legal/payment dependencies are clear.

## G. Definition of done

- One APK installs and runs all modules without a separate LocalProof install.
- Native Google Auth and Admin Key Auth both work end-to-end with server verification.
- Merchant and Owner/Admin data boundaries pass negative authorization tests.
- Every module has real API-backed states, loading/empty/error/offline states; no placeholder screens.
- LocalProof parity, privacy consent, offline queue and device revoke pass.
- API 36 build, unit/instrumentation tests, Worker tests and lint pass on the same PR head.
- Accessibility and physical Android 16 device QA pass.
- Payment status labels and reports never misrepresent observations as bank-confirmed funds.
- Signed release and production rollout require separate Owner approval.

**Important:** This is an expanded product scope, not evidence that these features have already been implemented. Keep PR #31 draft until P0 and the agreed P1 release gates pass.