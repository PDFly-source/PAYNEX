# PAYNEX Master API (Stage 1.6) — Android contract

Owner-only personal UPI. All routes below require the **native owner session**
`Authorization: Bearer <access_token>` (from `/api/native/owner/*` sign-in).
API keys (`pk_*`/`sk_*`/`pn_*`, header or `x-api-key`) get `403 {code:"owner_only"}`;
no session gets `401 {code:"unauthenticated"}`.

Canonical prefix: **`/api/v1/owner/master/…`**. The same master routes also
answer directly under `/api/v1/owner/…` (alias), except paths already owned by
Stage 1 / gateway (`profile`, `orders` POST, `orders/:id/confirm|cancel|reject`,
`payment-links` POST/GET/disable, `dashboard/*`, `ledger*`, `gateway/*`).

Amounts are always **integer paise** (`amount_minor`). Every response carries
`bank_verified:false`. Errors are `{error, code, bank_verified:false}`.

## Honesty + auto-confirm (owner correction)

- Order states: `pending → observed_paid → confirmed`, plus
  `rejected|expired|cancelled`. `bank_verified` is **always false**.
- **Auto-confirm:** a LocalProof notification from an owner-enabled **trusted
  UPI/bank package** matching a **pending, unexpired, live** order by
  **exact payable amount + unique UTR** — or with **no UTR** (Slice/Paytm
  credit notifications carry none), exact amount against the **newest
  pending order created before `observed_at`** — auto-confirms
  immediately: ledger entry
  + gateway `order.confirmed` webhook fire, order gets
  `confirmation_label:"Auto-confirmed Notification matched"`,
  `confirmation_source:"localproof_notification"`, `bank_verified:false`.
- Toggle `auto_confirm_notification_enabled` is **ON by default** (owner
  decision). Settings responses include `auto_confirm_risk_note`: a fake or
  misread notification with exact amount + unique UTR can confirm before the
  owner checks their bank/UPI app.
- Default trusted packages (editable in settings):
  `com.google.android.apps.nbu.paisa.user`, `com.phonepe.app`,
  `net.one97.paytm`, `indwin.c3.shareapp` (Slice), `in.org.npci.upiapp`.
  Stored lists that are empty or equal the old 0045 default (which lacked
  Slice) are upgraded to these defaults on read. A parser rule with
  `trusted:true` + `source_package` also counts as owner-enabled.
- **Mismatch / duplicate UTR / ambiguous (UTR)** exact-amount matches go to
  **observed review only** (unmatched inbox / UTR reviews), never auto-confirm.
- **Cross-app duplicate:** the same no-UTR credit reported by a second app
  within 3 minutes (Slice + Paytm both notify one credit) returns
  `outcome:"duplicate_notification"` and never confirms a second order.
- **SMS and statement CSV never auto-confirm.** They produce
  `observed_paid` at most. CSV import auto-matches and ticks bank-match;
  it does not confirm. Screenshot/UTR verification (below) is the one
  exception, behind its own default-ON toggle with a fake-screenshot
  risk warning; LocalProof screenshot *evidence* still only observes.
- Bank-match **auto-ticks on notification credit**. An open unmatched credit
  **auto-links to a later exact-amount order**; if it was a trusted
  notification (unique UTR, or no-UTR observed recently) that order
  auto-confirms on creation, so a create-order response may already be
  `status:"confirmed"` with the auto-confirm label.
- **Paise offset** is optional, **OFF by default**, always server-calculated
  (`offset_paise` 1..`paise_offset_max`, smallest free payable amount).
  Client-supplied offsets are ignored. `payable_amount_minor = base + offset`.
- Pause mode blocks new live orders, payment-link creation/claim and gateway
  live orders (`409 collection_paused`). Test-mode gateway orders unaffected.

## Home / settings / pause

### `GET /master/home/summary` (alias `/master/home`)
```json
{ "paused": false, "collection_enabled": true,
  "observer": {"status":"online|stale|no_device","active_devices":1,"last_seen_at":"…","devices":[…]},
  "auto_confirm": {"enabled":true,"trusted_notification_packages":[…],
                   "label":"Auto-confirmed Notification matched","risk_note":"…"},
  "paise_offset_enabled": false,
  "today": {"confirmed_minor":0,"confirmed_count":0},
  "month": {"confirmed_minor":0,"confirmed_count":0},
  "cap_meter": {"daily":{"used_minor":0,"cap_minor":200000,"percent":0},
                "monthly":{"used_minor":0,"cap_minor":2000000,"percent":0}},
  "target": {"daily":{"target_minor":0,"achieved_minor":0,"percent":0},
             "monthly":{"target_minor":0,"achieved_minor":0,"percent":0}},
  "success_rate_30d": 95.0, "pending_count":0, "observed_count":0,
  "unmatched_count":0,
  "ticker":[{"order_id":"…","reference":"PNX…","amount_minor":15000,
             "status":"confirmed","confirmation_label":"…","at":"…","bank_verified":false}],
  "computed_at":"…", "bank_verified":false }
```
Cap usage counts pending+observed+confirmed created today/this month (IST).

### `GET /master/settings` · `PUT|PATCH /master/settings`
GET → `{settings:{…}, bank_verified:false}`. PATCH accepts any subset:
```json
{ "paused": false, "pause_reason": null,
  "daily_cap_minor": 200000, "monthly_cap_minor": 2000000,
  "max_order_minor": 200000, "max_open_orders": 20,
  "daily_target_minor": 0, "monthly_target_minor": 0,
  "paise_offset_enabled": false, "paise_offset_max": 9,
  "auto_confirm_notification_enabled": true,
  "trusted_notification_packages": ["com.phonepe.app"],
  "theme": "cosmic_cyan_violet", "layout": "standard",
  "tts_enabled": false, "tts_language": "en", "tts_rate": 1.0,
  "qr_card_style": "premium_glass",
  "branding": {"display_name":null,"headline":null,"accent_color":"#00CFFF",
               "logo_text":null,"support_text":null},
  "receipt_template": "Receipt {reference} Rs {amount} {label}",
  "receipt_footer": null, "extra": {} }
```
Caps must satisfy `max_order ≤ daily ≤ monthly` and sync into the owner
profile used by order creation. Branding headline shows on hosted checkout
and payment-link pages. Receipt placeholders: `{payee_name} {upi_id} {amount}
{reference} {status} {label} {customer_ref}`.

### `GET /master/pause` · `POST /master/pause {"paused":true,"reason":"…"}`
→ `{paused, pause_reason, paused_at, bank_verified:false}`

## Orders

Existing: `POST /api/v1/owner/orders` (Idempotency-Key required,
`{amount_minor, note?, customer_ref?, expiry_minutes?, mode?:"live"|"test"}` —
`mode:"test"` (Android sandbox) creates an isolated test order: pause/caps/
paise-offset/auto-link skipped, never ledger/dashboard, `503
sandbox_not_provisioned` before migration 0044; invalid mode → `400`) → `201 {order:{id,
reference, base_amount_minor, offset_paise, payable_amount_minor, status,
upi_id, payee_name, upi_intent, upi_open_intent, qr_payload, confirmation_label, expires_at}}`)
— `upi_intent`/`qr_payload` is the full QR intent (with `tr`/`tn`);
`upi_open_intent` is the **Open UPI App** intent, `pa/pn/am/cu` only
(Paytm UPI Risk Policy rejects `tr`/`tn` app-to-app intents),
`GET /orders/:id`, `POST /orders/:id/confirm {attestation:true, utr?}`,
`…/cancel`, `…/reject {reason?}`. Blocked `customer_ref` → `403 customer_blocked`.

### `GET /api/v1/owner/orders?search=&status=&mode=&customer_ref=&tag=&from=&to=&archived=&limit=&offset=`
Superset list (master). `archived` omitted = unarchived only, `true` = archived
only, `all` = both. → `{orders:[{…order fields…, amount_minor,
archived, tags:[{id,name,color}], bank_verified:false}], limit, offset}`.
`checkout_token_hash`/`utr_hash` are never returned; `utr_masked` is.

### Order actions (POST unless noted)
- `/master/orders/:id/archive` — terminal orders only, else `409 invalid_state`.
  `/master/orders/:id/unarchive`
- `/master/orders/:id/grace-extend {"minutes":60}` (5..1440, max 5 extensions;
  pending or expired → pending with new `expires_at`)
- `/master/orders/:id/mismatch/accept {"accept":true,"note":"…"}` →
  `observed_paid` only; owner still confirms explicitly.
- `GET|POST /master/orders/:id/dispute-notes` — POST `{"note":"…","status":"open|resolved"}`
- `POST /master/orders/:id/screenshot`
  `{"filename":"proof.png","content_type":"image/png|image/jpeg|image/webp",
    "data_base64":"…","note":"…","claimed_amount_minor":15000,"utr":"…"}`
  Decoded cap **512 KB**, magic bytes must match type (`415`/`413` otherwise).
  Stored as capped base64 in D1 (no R2 binding). Never changes order state.
  → `201 {screenshot:{id,order_id,content_type,size_bytes,sha256_hex}, order_status}`
- `GET /master/orders/:id/screenshots` (metadata list)
- `GET /master/screenshots/:id` metadata · `GET /master/screenshots/:id/content`
  raw image bytes · `DELETE /master/screenshots/:id`
- `POST /master/orders/:id/tags {"tag":"stall"}` ·
  `DELETE /master/orders/:id/tags/:name`
- `GET /master/receipt/:orderId` → `{receipt_text, order}`

## Unmatched inbox + evidence

### `GET /master/unmatched?status=open|linked|dismissed`
→ `{unmatched:[{id,source,source_package,app_label,amount_minor,direction,
utr_masked,observed_at,candidate_order_ids,reason,status,linked_order_id,
duplicate_utr,created_at}]}`
### `POST /master/unmatched/:id/link {"order_id":"…"}`
Exact amount required. Trusted notification (UTR or no-UTR) + pending
unexpired order → auto-confirm with label; otherwise `observed_paid`.
### `POST /master/unmatched/:id/dismiss`
### `POST /master/unmatched` — same body as evidence ingest below.

### `POST /master/localproof/evidence`
```json
{ "source": "localproof_notification|notification|sms|screenshot|manual|bank_statement",
  "source_package": "com.phonepe.app", "app_label": "PhonePe",
  "device_id": "…", "amount_minor": 15000, "direction": "credit",
  "utr": "123456789012", "observed_at": "2027-01-02T10:00:00Z",
  "order_id": "optional hint" }
```
Raw `notification_text`/`sms_text`/`raw_text` → `400 raw_text_prohibited`
(minimised parsed fields only; raw text is never stored).
Responses by outcome:
- `201 {outcome:"auto_confirmed", order_id, order_status:"confirmed",
  confirmation_label:"Auto-confirmed Notification matched",
  auto_confirm_reason:"exact_amount_unique_utr|exact_amount_newest_pending_no_utr|exact_amount_no_utr_notification|exact_amount_unique_paise_time_window"}`
- `202 {outcome:"observed", order_status:"observed_paid"}`
- `202 {outcome:"unmatched", unmatched_credit_id}`
- `202 {outcome:"ambiguous_review", unmatched_credit_id, candidate_order_ids}`
  (UTR evidence with several same-amount candidates)
- `202 {outcome:"duplicate_notification", duplicate_notification:true, order_id}`
  (cross-app duplicate of the same no-UTR credit within 3 minutes)
- `202 {outcome:"mismatch_review", amount_mismatch:true, order_status:"observed_paid"}`
- `409 {outcome:"duplicate_utr", duplicate_utr:true}`
All include `evidence_id, trusted_package, auto_confirm_enabled, bank_verified:false`.

Device-signed events keep using `POST /api/v1/localproof/events`
(headers `x-localproof-device/-timestamp/-nonce/-signature`, body
`{event_uuid,source_package,parser_version,amount_minor,currency,observed_at,utr,direction}`).
Response adds `master_outcome` and, on auto-confirm,
`state:"AUTO_CONFIRMED_NOTIFICATION_MATCHED"`, `confirmation_label`,
`payment_marked_paid:true`, `bank_verified:false`.

### `GET /master/localproof/evidence` · `GET /master/localproof/devices`
Devices list + auto-confirm toggle/trusted packages/risk note.
`POST /master/localproof/devices/:id/revoke`
(Enrolment stays `POST /api/v1/localproof/devices {label, public_key_jwk}`.)

### `GET /master/utr-reviews` — duplicate/mismatch review queue with `duplicate_utr` flag.

## Customers / tags

- `GET /master/customers?search=&vip=true&blocked=true` — stored customers
  merged with order-derived refs: `{customers:[{customer_ref,display_name,
  phone,email,notes,is_vip,is_blocked,blocked_reason,order_count,
  confirmed_minor,last_order_at}]}`
- `POST /master/customers {customer_ref,display_name?,phone?,email?,notes?,is_vip?,is_blocked?}`
- `PATCH /master/customers/:customer_ref` (same fields)
- `POST /master/customers/:customer_ref/vip {"is_vip":true}` · `…/block {"blocked_reason":"…"}` · `…/unblock`
- `GET|POST /master/tags {"name":"stall","color":"#A6E22E"}` · `DELETE /master/tags/:id`

## Money

### `GET /master/money/analytics?from=&to=&status=&app_id=`
→ `{totals_by_status, confirmed_minor, confirmed_count, avg_ticket_minor,
app_breakdown:[{source,count,confirmed_minor}] (gateway app_id or
direct/payment_link), peak_hour_ist:{hour,count,amount_minor},
daily_series:[{day,count,amount_minor}], expenses_minor,
refunds_adjustments_minor, net_minor, bank_verified:false}`

### Expenses CRUD
- `GET /master/expenses?from=&to=&category=` → `{expenses,total_minor}`
- `POST /master/expenses {"title":"…","category":"ops","amount_minor":5000,"spent_at":"…","note":"…"}`
- `GET|PATCH|DELETE /master/expenses/:id`

### Refund / adjustment records (records only — PAYNEX never moves money)
- `GET /master/refunds` → `{refunds_adjustments:[…]}`
- `POST /master/refunds {"order_id":"…","kind":"refund|adjustment","amount_minor":2000,"reason":"…","method":"upi"}`
  Refund above order amount → `422 refund_exceeds_order`.
- `PATCH /master/refunds/:id {"status":"recorded|void","reason":"…"}` · `DELETE …`
  (`/master/adjustments` is an alias for list/create with kind=adjustment.)

### Export
- `GET /master/export.csv?type=orders|expenses|ledger|refunds&from=&to=`
  → `text/csv` attachment. Orders CSV includes `confirmation_label,bank_verified`.
- `GET /master/export.pdf?type=…` → simple server-generated PDF (`application/pdf`).
- `POST /master/export {"format":"csv|pdf","type":"orders","from":"…","to":"…"}`

## Payment links / multi-UPI

Existing create/list/disable stay in Stage 1:
`POST /api/v1/owner/payment-links` (Idempotency-Key;
`{amount_minor,max_uses:1..1000,expiry_minutes:5..43200,label,note}`),
`GET …/payment-links`, `POST …/payment-links/:id/disable`.
Master upgrade:
- `PATCH /master/payment-links/:id {"max_uses":5,"expiry_minutes":120|null,
  "extend_minutes":1440,"expires_at":"…","enabled":true,"label":"…","note":"…"}`
  (`extend_minutes` 5..43200 adds to current expiry; Android alias)
  (`max_uses` cannot drop below current uses)
- `DELETE /master/payment-links/:id`

Multi-UPI:
- `GET /master/upi-accounts` → `{upi_accounts:[{id,label,upi_id,payee_name,is_active,…}],
  active_upi_id, collection_enabled}`
- `POST /master/upi-accounts {"label":"Second","upi_id":"second@upi","payee_name":"…"}`
- `PATCH /master/upi-accounts/:id {"label":"…"}` · `DELETE …` (active → `409`)
- `POST /master/upi-accounts/:id/activate {"confirm_collection_reset":true}`
  → switches active UPI and **resets collection** (`collection_enabled:false`).
  Without the flag → `400 collection_reset_confirmation_required`.
- `POST /master/upi-accounts/confirm-collection {"attestation":true}`
  → re-enables collection for the active UPI (refused while paused).

## Telegram

- `GET /master/telegram` → `{telegram:{configured,enabled,chat_id_masked,
  token_configured,notify_observed,notify_confirmed,last_sent_at,last_error}}`
  **Bot token is AES-GCM encrypted at rest and never returned.**
- `PUT /master/telegram {"bot_token":"123456:AA…","chat_id":"42424242",
  "enabled":true,"notify_observed":true,"notify_confirmed":true}`
  (omit `bot_token` to keep the stored one)
- `DELETE /master/telegram`
- `POST /master/telegram/test` → `{ok,sent}`
Sends automatically on observed and confirmed (including auto-confirm and
manual confirm), message includes `Bank verified: No`. Delivery log rows are
kept server-side (`owner_telegram_logs`); failures never block payments.

## Developer / ops

- `GET /master/health/ping` → `{ok,db_ok,latency_ms,server_time}`
- `POST /master/hmac/test {"secret":"whsec_…","message":"…","signature":"<hex>"}`
  → `{message,signature,valid}`. Or verify a stored webhook secret:
  `{"app_id":"…","mode":"live","order_id":"…","status":"confirmed","timestamp":1700000000,"signature":"<hex>"}`
  (message = `order_id.status.timestamp`). Secret is never stored/logged.
- `GET /master/webhook-logs?status=queued|delivering|delivered|failed|dead`
  → `{webhook_logs:[{delivery_id,status,attempt,response_status,next_retry_at,
  event_id,event_type,order_id,app_id,endpoint_url,created_at,updated_at}]}`
- `POST /master/webhook-logs/:deliveryId/retry` (dead/failed re-queue + attempt now)
- `POST /master/webhook-logs/retry-due`
- `GET /master/api-logs` → master request log `{method,path,status,duration_ms,actor,created_at}` (no bodies/secrets)
- `GET /master/idempotency` → inspector `{scope,key_hash_prefix,request_hash_prefix,
  resource_id,created_at,response}` with token/secret fields redacted.
- `POST /master/playground {"method":"GET|POST|PATCH|PUT|DELETE",
  "path":"/api/v1/owner/profile","body":{…},"idempotency_key":"…"}`
  Owner-session only, allowlisted internal owner routes only (profile, orders,
  dashboard, ledger, payment-links, master/* except playground/telegram).
  → `{status,duration_ms,response}`. Anything else → `403 playground_not_allowlisted`.
- `POST /master/diagnostics {"level":"debug|info|warn|error","event":"…",
  "message":"…","context":{…},"app_version":"…"}` (secret-looking context keys redacted)
  · `GET /master/diagnostics?level=error`
- Parser rules: `GET|POST /master/parser-rules`
  `{"name":"Bank app","source_package":"com.bank.app","app_label":"Bank",
    "direction":"credit","amount_regex":"…","utr_regex":"…",
    "enabled":true,"trusted":false,"priority":100}`
  · `PATCH|DELETE /master/parser-rules/:id`
  · `POST /master/parser-rules/test {"source_package":"…","text":"Rs. 123.45 credited. UTR: …"}`
    → `{amount_minor,utr_masked,matched_rule_id,stored:false}` (sample never stored)
- Bank match: `GET /master/bank-match?status=matched|review|unmatched|dismissed`
  → `{bank_matches:[{id,order_id,source,amount_minor,utr_masked,value_date,
  narration,status,ticked,matched_at}]}`
  · `POST /master/bank-match/import-csv {"csv":"date,amount,utr,narration\n2027-01-02,240.00,101010101010,UPI credit\n"}`
    Columns recognised: `date|value_date|txn_date`, `amount|credit|deposit`
    (rupees) or `amount_minor`, `utr|reference|ref_no`,
    `narration|description|particulars`. Max 500 rows / 256 KB.
    → `{matched,review,unmatched,observed,results}` — auto-match by
    UTR+amount+date (fallback amount+date), tick matched, pending → observed,
    **never auto-confirm**.
  · `POST /master/bank-match/:id/accept {"order_id":"…"}` → tick + observed only
  · `POST /master/bank-match/:id/dismiss`
- Sweep: `POST /master/sweep/run` → `{expired_orders,pending_orders,
  unmatched_credits,reminders_created}` (never confirms)
  · `GET /master/sweep/reminders` · `POST /master/sweep/reminders/:id/acknowledge {"note":"…"}`

## Migrations / limits

- `0045_master_settings.sql` — settings/pause/caps/targets/offset/auto-confirm
  toggle+trusted packages, multi-UPI, customers, tags, parser rules,
  branding/receipt (in settings), encrypted Telegram config+logs.
- `0046_master_orders_evidence.sql` — `owner_orders` rebuild (offset CHECK,
  archive/grace/confirmation label/source columns; data preserved), dispute
  notes, screenshot proofs, unmatched credits, evidence, expenses,
  refunds/adjustments, API logs, diagnostics, bank matches, sweep reminders.
  Both are probe-guarded in deploy workflows (apply once, in order, after 0044).
- Before 0045/0046 are applied, settings reads return safe defaults
  (paused=false, offset OFF, auto-confirm ON with default trusted packages)
  and master routes return `503 master_not_provisioned`; existing Stage 1 /
  gateway behaviour is unchanged.
- Screenshot storage is D1 base64 capped at 512 KB decoded (no R2 binding).
- Export caps at 5000 rows; PDF is a simple text PDF.
- Telegram/webhook delivery is best-effort and never blocks confirmation.

## Android alias routes (same handlers)

The Android client also calls these; all are served with the same semantics:

- `POST /api/v1/owner/collection/pause {"paused":bool}` = pause toggle
- `POST /api/v1/owner/verify-utr {"utr":"…"}` → `{found,status,reference,order_id,amount_minor,duplicate,utr_masked,bank_verified:false}` (lookup only, never confirms)
- `POST /api/v1/owner/orders/:id/extend {"minutes":15}` = grace-extend
- `POST /api/v1/owner/orders/:id/dispute {"note":"…"}` = dispute note
- `POST /api/v1/owner/orders/:id/archive {"archived":bool}` (false = unarchive)
- `POST /api/v1/owner/orders/:id/accept-flag {"flag":"…"}` = mismatch accept (observed only)
- `GET /api/v1/owner/unmatched` · `POST …/unmatched/:id/match {"order_id":"…"}` · `…/dismiss`
- `GET /api/v1/owner/customers` · `POST …/customers/:key/flags {"vip":bool,"blocked":bool}`
- `POST /api/v1/owner/ledger/entries {"kind":"expense|refund|adjustment","amount_minor":1500,"direction":"debit","note":"…","tags":[…]}`
  (expense → expenses; refund/adjustment → records) ·
  `PATCH …/ledger/entries/:id {"bank_matched":bool}` or `{"tags":[…]}`
- `GET /api/v1/owner/devices` · `DELETE /api/v1/owner/devices/:id` (revoke)
- `GET /api/v1/owner/gateway/webhook-logs` · `POST …/gateway/webhook-logs/:id/retry`
- `GET /api/v1/owner/developer/idempotency` = idempotency inspector
- `POST /api/v1/owner/local-proof/evidence` — Android body accepted as-is:
  `{amount_minor,utr,app_package,app_label,observed_at,source:"notification_listener",auto_confirm:bool,test:bool}`.
  `auto_confirm:false` forces observed review; `test:true` records sandbox
  evidence without touching orders. Response includes
  `{outcome,status,matched,auto_confirmed,confirmation_label,bank_verified:false}`
  where `status` is the order status/outcome (e.g. `"confirmed"`).
- `POST /api/v1/owner/local-proof/reconcile` — self-heal: open unmatched
  credits + observed trusted evidence re-match newest live exact-amount
  order and auto-confirm; returns `{confirmed[], linked_observed[],
  still_open[{reason}], bank_verified:false}`. Android calls it on app
  open, after every queue flush, and from a 15-min WorkManager job.
  `GET /api/v1/owner/unmatched` also reconciles before listing.
- `GET /api/v1/owner/local-proof/status` → observer status + auto-confirm config
- `POST /api/v1/owner/telegram/notify {"chat_id":"…","event":"auto_confirmed","order_id":"…","amount_minor":15000,"message":"…"}`
  Sends via the configured bot (token from Telegram config); `409 not_configured`
  when no bot token/chat is saved server-side.
- `POST /api/v1/owner/sandbox {"enabled":bool}` stores the sandbox preference
  (gateway test-mode orders remain the isolated test lane).
- `PATCH /api/v1/owner/profile` extras are applied to master settings:
  `auto_confirm` (bool), `checkout_brand_name`, `checkout_brand_color`,
  `checkout_message`, `daily_cap_minor`, `monthly_cap_minor`,
  `paise_mode:"exact|unique_offset"`.


## Verification priority + Merchant Intent Mode (migrations 0047/0049)

**Owner priority (2027-01-02): 1) Notification first — instant
auto-confirm, no waiting for UTR. 2) UTR ID second — only when the
notification fails. 3) Screenshot third — only when the UTR has a
problem; OCR must read UTR + exact amount + payee + success.**
Any one proof confirms **exactly once**: the same payment arriving
again by another proof (notification+UTR+screenshot, any order) is
`already_confirmed`/duplicate and never double-ledgers or
double-webhooks; a different UTR/amount after confirmation is
suspicious review. Settings/checkout/status responses carry
`verification_priority`, `verification_priority_note` and
`verification_waiting_copy`; Collect/checkout waiting UI shows the
same 1→2→3 order. Fraud controls: global duplicate-UTR block
(orders/ledger/evidence/verifications/bank-matches/screenshots/
personal lane), duplicate screenshot SHA-256 block, exact
amount/payee/time-window checks, screenshot success-marker
requirement, 8 failed attempts/15 min/order rate limit (429;
notification still confirms), 10 screenshot uploads/hour/order,
suspicious-review queue (`owner_utr_reviews`) and an append-only
audit log (`audit_logs`, masked UTR only) for every outcome.

### UTR/screenshot auto-confirm (priority 2/3)

Toggle `auto_confirm_screenshot_utr_enabled` in master settings,
**default ON** (owner decision). Settings responses include
`screenshot_utr_risk_note` and `screenshot_utr_label`. A fake/edited
screenshot or invented UTR from anyone with the checkout link can
confirm an unpaid order — that risk is shown wherever the toggle
lives. OFF sends every submission to observed review.

Auto-confirm requires ALL of: toggle ON; pending/observed **live**
unexpired order; UTR exactly 12 digits; UTR globally unique;
**stated** exact amount (never guessed from the order — UTR proof
needs typed/extracted amount, screenshot proof needs OCR amount);
payee VPA/name match when supplied/extracted (screenshot proof
requires readable payee + success marker + no failed marker);
extracted paid-at inside the order window (±5 min) when readable. Confirmation goes through the same
exactly-once path as notification auto-confirm (one ledger entry, one
gateway webhook, receipt from the order) with label
**`Auto-confirmed • Screenshot/UTR matched`**,
`confirmation_source:"screenshot_utr"`, `bank_verified:false`.
Cross-proof replay is idempotent `already_confirmed` (see priority above).

OCR: **server does no OCR** and checkout does no OCR (no Tesseract).
Owner app runs ML Kit on-device text recognition and sends extracted
fields (`extracted_amount_minor`, `extracted_payee_vpa/name`,
`extracted_paid_at`, `ocr_engine:"mlkit_on_device"`) or `ocr_text`
for server-side field extraction. Checkout payers type the 12-digit
UTR + exact amount, or upload a screenshot: with a typed UTR it
verifies immediately; screenshot-only is stored and queued for
owner-app OCR review (`screenshot_stored_review`, order observed).

- `POST /api/v1/owner/verify-payment`
  `{order_id?,utr,amount_minor?,extracted_*,ocr_text?,screenshot_id?,source?}`
  → `200 auto_confirmed|already_confirmed`, `201/202/409/422` review
  outcomes (`review|duplicate_utr|amount_mismatch|payee_mismatch|
  time_mismatch|invalid`) with `bank_verified:false`. Without
  `order_id`, resolves by exact amount among open live orders;
  zero/multiple candidates never auto-confirm.
- `GET /api/v1/owner/verifications[?status=]` → verification history,
  `pending_screenshots` OCR-review queue, toggle/risk/label.
- `POST /api/v1/owner/master/orders/:id/screenshot` — upload; with
  UTR/OCR fields it verifies (may auto-confirm), without it stores
  for OCR review. `…/verify-screenshot` and `…/verify-payment` are
  the same verification bound to the order.
- Checkout: `POST /api/v1/checkout/orders/:publicToken/utr-claim` and
  `POST …/screenshot`; gateway: `POST /api/v1/gateway/checkout/:token/
  utr-claim` and `POST …/screenshot`. Both may auto-confirm.

### Merchant Intent Mode (no-block route)

Personal-VPA app-to-app intent is NPCI-blocked (since 1 Apr 2024) and
PAYNEX cannot override payer apps/banks. The real route is the
owner's verified merchant/business UPI (free from Paytm/PhonePe/
Google Pay Business; owner obtains it, PAYNEX never asks its
password) with merchant intent parameters
`pa/pn/mc/tr/tn/am/cu/mode=02[/orgid]`. No PSP fee in PAYNEX;
provider terms are between owner and provider. Payer app/bank can
still decline for limits/risk/self-payment; QR + copy stay fallback.

Settings `merchant_intent:{enabled,vpa,name,mcc,orgid,provider,
verified_at,last_test_at,last_test_status,configured,status}`.
Enabling requires VPA + merchant name + 4-digit MCC; orgid is
recommended/optional. `verified_at` is **owner-attested** — PAYNEX
cannot verify a VPA with NPCI/provider. Changing merchant identity
clears attestation/test status unless re-attested in the same save.
Settings also return `merchant_intent_notice` and the 5-step
`merchant_intent_setup_guide`.

New **live** orders snapshot `collection_mode:"merchant_intent"` +
merchant VPA/name/MCC/orgid when enabled (test orders never collect
to the real merchant VPA); issued orders keep their snapshot.
Checkout/Collect then make Open UPI App primary with merchant copy;
otherwise personal QR-first with may-be-blocked copy.

- `GET /api/v1/owner/merchant-intent` → config, status, notice, guide.
- `POST /api/v1/owner/merchant-intent/test {amount_minor?}` (₹1–₹100,
  default ₹1) → merchant test intent; records `intent_created`.
  Pay from a different account/app — self-pay proves nothing.
- `POST /api/v1/owner/merchant-intent/test-result
  {status:"success|failed|blocked"}` → stored
  `owner_reported_<status>`, explicitly not PAYNEX-verified.
