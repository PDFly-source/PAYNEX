import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");

test("payment initiation never treats a UPI redirect as payment confirmation", () => {
  assert.match(source, /status:\s*"pending"/);
  assert.match(source, /does not confirm payment/);
  assert.match(source, /verification_source,provider_code,provider_order_id\) VALUES/);
  assert.match(source, /paytmEnabled \? 'paytm_pg' : 'unverified'/);
});

test("idempotency keys are validated and stored as merchant-scoped hashes", () => {
  assert.match(source, /Invalid Idempotency-Key header/);
  assert.match(source, /sha256\(row\.merchant_id \+ ":" \+ idempotencyKey\)/);
  assert.match(source, /INSERT OR IGNORE INTO idempotency_keys/);
  assert.match(source, /SELECT response_json FROM idempotency_keys WHERE key=\? AND merchant_id=\?/);
});

test("webhook signing secrets are encrypted before persistence", () => {
  assert.match(source, /encryptSecret\(secret, env\.WEBHOOK_ENCRYPTION_KEY\)/);
  assert.match(source, /secret_encrypted/);
  assert.match(source, /AES-GCM/);
  assert.match(source, /WEBHOOK_ALLOWED_HOSTS/);
  assert.match(source, /allowedWebhookHosts\.includes\(targetHost\)/);
});

test("merchant-owned resources are scoped by authenticated merchant id", () => {
  assert.match(source, /WHERE merchant_id=\?/);
  assert.match(source, /WHERE id=\? AND merchant_id=\?/);
});

test("webhook delivery signs payloads and refuses redirects", () => {
  assert.match(source, /signWebhook\(secret, timestamp, body\)/);
  assert.match(source, /redirect:\s*"manual"/);
  assert.match(source, /x-paynex-signature/);
  assert.match(source, /WEBHOOK_ALLOWED_HOSTS/);
});

test("webhook delivery retries with bounded exponential backoff", () => {
  assert.match(source, /maxAttempts = 8/);
  assert.match(source, /Math\.min\(3600, 30 \* \(2 \*\* \(attempt - 1\)\)\)/);
  assert.match(source, /status='delivered'/);
  assert.match(source, /status='failed'/);
});

test("only verified payment success can be queued for webhook delivery", () => {
  assert.match(source, /enqueueVerifiedTransactionEvent/);
  assert.match(source, /Only verified transactions can emit payment\.succeeded/);
});

test("merchants can disable only their own webhook endpoints", () => {
  assert.match(source, /UPDATE webhook_endpoints SET enabled=0 WHERE id=\? AND merchant_id=\? AND enabled=1/);
  assert.match(source, /webhook\.disabled/);
  assert.match(source, /UPDATE webhook_deliveries SET status='failed'.*WHERE endpoint_id=\?/);
});

test("CORS only reflects explicitly configured origins", () => {
  assert.match(source, /configured\.includes\(origin\) \? origin : "null"/);
  assert.doesNotMatch(source, /configured === "\*"|CORS_ORIGIN \|\| "\*"/);
});

test("API keys can be listed, created once, and revoked within merchant scope", () => {
  assert.match(source, /POST" && url\.pathname === "\/api\/v1\/api-keys"/);
  assert.match(source, /SELECT id,label,last_used_at,created_at FROM api_keys WHERE merchant_id=\? AND revoked_at IS NULL/);
  assert.match(source, /UPDATE api_keys SET revoked_at=datetime\('now'\) WHERE id=\? AND merchant_id=\? AND revoked_at IS NULL/);
  assert.match(source, /api_key\.created/);
  assert.match(source, /api_key\.revoked/);
});

test("dashboard summary is authenticated and merchant-scoped", () => {
  assert.match(source, /url\.pathname === "\/api\/v1\/summary"/);
  assert.match(source, /FROM transactions WHERE merchant_id=\?/);
  assert.match(source, /FROM payment_links WHERE merchant_id=\?/);
  assert.match(source, /verified_volume_minor/);
});

test("CORS preflight uses a bodyless 204 response", () => {
  assert.match(source, /new Response\(null,\s*\{\s*status:\s*204/);
  assert.match(source, /access-control-max-age/);
  assert.match(source, /["\x27]?vary["\x27]?:\s*"Origin"/);
});

test("API routes enforce IP-based rate limits with stricter payment initiation limits", () => {
  assert.match(source, /async function enforceRateLimit/);
  assert.match(source, /cf-connecting-ip/);
  assert.match(source, /payment-initiate/);
  assert.ok(source.includes('routeClass === "payment-initiate" ? 20'));
  assert.ok(source.includes('routeClass === "checkout-session" ? 12'));
  assert.ok(source.includes('routeClass === "checkout-events" ? 60'));
  assert.match(source, /INSERT INTO rate_limits/);
  assert.match(source, /status: 429/);
  assert.match(source, /"retry-after"/);
});

test("transaction listing validates and applies merchant-scoped date filters", () => {
  assert.match(source, /const from = url\.searchParams\.get\("from"\)/);
  assert.match(source, /const to = url\.searchParams\.get\("to"\)/);
  assert.match(source, /date\(created_at\) >= date\(\?\)/);
  assert.match(source, /date\(created_at\) <= date\(\?\)/);
  assert.match(source, /from > to/);
  assert.match(source, /Date range cannot exceed 367 calendar days/);
});

test("analytics reports daily trends and currency-separated verified revenue", () => {
  assert.match(source, /url\.pathname === "\/api\/v1\/analytics"/);
  assert.match(source, /GROUP BY date\(created_at\)/);
  assert.match(source, /GROUP BY currency/);
  assert.match(source, /verified_by_currency/);
  assert.match(source, /Do not combine different currencies/);
  assert.match(source, /WHERE " \+ where/);
});

test("dashboard is served from same-origin Worker static assets", () => {
  assert.match(source, /env\.ASSETS\.fetch/);
  assert.match(source, /"\/dashboard"/);
});

test("dashboard API key is session-memory only and is not persisted", async () => {
  const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
  assert.match(dashboard, /let apiKey=""/);
  assert.match(dashboard, /apiKey\s*=\s*\$\("apiKey"\)\.value\.trim\(\)/);
  assert.doesNotMatch(dashboard, /localStorage|sessionStorage|document\.cookie/);
  assert.match(dashboard, /x-api-key/);
});

test("dashboard exposes payment link create, list, copy and disable controls", async () => {
  const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
  assert.match(dashboard, /id="createLink"/);
  assert.match(dashboard, /function renderLinks/);
  assert.match(dashboard, /data-disable/);
  assert.match(dashboard, /data-copy/);
  assert.match(dashboard, /const money=/);
});

test("API authentication rejects suspended and pending merchants", () => {
  assert.match(source, /JOIN merchants m ON m\.id=k\.merchant_id/);
  assert.match(source, /m\.status = 'active'/);
});

test("dashboard API key controls support one-time creation and revocation", async () => {
  const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
  assert.match(dashboard, /id="createKey"/);
  assert.match(dashboard, /id="refreshKeys"/);
  assert.match(dashboard, /data-revoke-key/);
  assert.match(dashboard, /Copy this key now/);
  assert.match(dashboard, /api-keys\//);
});

test("merchant provisioning creates pending applications without API credentials", async () => {
  const script = await readFile(new URL("../../scripts/provision-merchant.mjs", import.meta.url), "utf8");
  assert.match(script, /'pending'/);
  assert.doesNotMatch(script, /randomBytes|api_keys/);
  assert.match(script, /approve-merchant\.mjs/);
});

test("merchant approval is conditional, audited and issues only hashed API keys", async () => {
  const script = await readFile(new URL("../../scripts/approve-merchant.mjs", import.meta.url), "utf8");
  assert.match(script, /PAYNEX_APPROVER/);
  assert.match(script, /status='pending'/);
  assert.match(script, /changes\(\)=1/);
  assert.match(script, /createHash\("sha256"\)/);
  assert.match(script, /merchant\.approved/);
  assert.match(script, /BEGIN IMMEDIATE/);
  assert.match(script, /COMMIT/);
});

test("audit log API is authenticated, merchant-scoped and bounded", () => {
  const route = source.slice(source.indexOf('/api/v1/audit-logs'), source.indexOf('/api/v1/audit-logs') + 1500);
  assert.match(route, /authenticate\(request, env\)/);
  assert.match(route, /WHERE merchant_id=\?/);
  assert.match(route, /limitRaw > 100/);
  assert.match(route, /offsetRaw > 10000/);
  assert.match(route, /ORDER BY created_at DESC,id DESC/);
});

test("dashboard renders merchant security activity history", async () => {
  const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
  assert.match(dashboard, /id="refreshAudit"/);
  assert.match(dashboard, /api\("\/api\/v1\/audit-logs\?limit=30"\)/);
  assert.match(dashboard, /function renderAudit/);
});

test("admin API requires a verified session and exact configured email allowlist", () => {
  assert.match(source, /const allowedEmail = String\(env\.ADMIN_EMAIL \|\| ""\)\.trim\(\)\.toLowerCase\(\)/);
  assert.match(source, /auth\.api\.getSession\(\{ headers: request\.headers \}\)/);
  assert.match(source, /session\?\.user\?\.emailVerified !== true/);
  assert.match(source, /email !== allowedEmail/);
  assert.match(source, /adminAuth\.ok/);
  assert.match(source, /providerId='google'/);
  assert.doesNotMatch(source, /ADMIN_API_TOKEN/);
});

test("admin merchant actions validate status transitions and audit changes", () => {
  assert.match(source, /url\.searchParams\.get\("status"\) \|\| "pending"/);
  assert.match(source, /\["pending", "active", "suspended"\]/);
  assert.match(source, /WHERE id=\? AND status=\?/);
  assert.match(source, /merchant\.approved|merchant\." \+ action/);
  assert.match(source, /Initial admin-approved key/);
  assert.match(source, /await sha256\(issuedKey\)/);
});

test("admin dashboard uses Google sign-in and supports merchant review", async () => {
  const dashboard = await readFile(new URL("../../dashboard/admin.html", import.meta.url), "utf8");
  assert.match(dashboard, /id="googleAdminSignIn"/);
  assert.match(dashboard, /sign-in\/social/);
  assert.match(dashboard, /callbackURL:location\.origin\+"\/admin"/);
  assert.match(dashboard, /verifyAdminSession\(\)/);
  assert.match(dashboard, /Approve \+ issue key/);
  assert.match(dashboard, /Suspend/);
  assert.match(dashboard, /Reactivate/);
  assert.match(dashboard, /One-time merchant API key/);
  assert.doesNotMatch(dashboard, /x-admin-token|id="token"/);
});

test("webhook delivery history is authenticated, merchant-scoped and paginated", () => {
  const start = source.indexOf('/api/v1/webhook-deliveries');
  const route = source.slice(start, start + 2600);
  assert.match(route, /authenticate\(request, env\)/);
  assert.match(route, /e\.merchant_id=\?/);
  assert.match(route, /limitRaw > 100/);
  assert.match(route, /offsetRaw > 10000/);
});

test("webhook retry only requeues failed deliveries for the owning merchant enabled endpoint", () => {
  const start = source.indexOf('/api/v1/webhook-deliveries/');
  const route = source.slice(start, start + 1900);
  assert.match(route, /status='failed'/);
  assert.match(route, /merchant_id=\?/);
  assert.match(route, /enabled=1/);
  assert.match(route, /webhook\.delivery_retried/);
});

test("merchant dashboard supports endpoint creation, disable, secret reveal and delivery retry", async () => {
  const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
  assert.match(dashboard, /id="createWebhook"/);
  assert.match(dashboard, /api\("\/api\/v1\/webhooks"/);
  assert.match(dashboard, /id="webhookSecret"/);
  assert.match(dashboard, /data-disable-webhook/);
  assert.match(dashboard, /api\("\/api\/v1\/webhook-deliveries\?limit=20"\)/);
  assert.match(dashboard, /data-retry-delivery/);
});

test("provider webhook event IDs are persisted for idempotent processing", async () => {
  const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
  const migration = await readFile(new URL("../migrations/0002_provider_events.sql", import.meta.url), "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS provider_events/);
  assert.match(migration, /PRIMARY KEY \(provider, provider_event_id\)/);
  assert.match(source, /INSERT OR IGNORE INTO provider_events/);
});

test("universal offers expose supported purchase types and keep PAYNEX fee at zero", () => {
  assert.match(source, /url\.pathname === "\/api\/v1\/offers"/);
  assert.match(source, /wallet_topup/);
  assert.match(source, /platform_fee_bps:0/);
  assert.match(source, /durationDays < 1/);
});
test("checkout attaches offer fulfilment to a pending transaction without trusting browser callbacks", () => {
  assert.match(source, /INSERT OR IGNORE INTO payment_fulfillments/);
  assert.match(source, /pending/);
  assert.match(source, /customer_email/);
  assert.match(source, /does not confirm payment/);
});
test("subscription and purchase activation requires verified transaction and is idempotent", () => {
  assert.match(source, /async function fulfillVerifiedTransaction/);
  assert.match(source, /t\.status='verified'/);
  assert.match(source, /INSERT OR IGNORE INTO subscriptions/);
  assert.match(source, /INSERT OR IGNORE INTO purchase_records/);
  assert.match(source, /fulfillVerifiedTransaction\(env, transactionId\)/);
});
test("subscription and purchase listing APIs are authenticated and merchant-scoped", () => {
  assert.match(source, /url\.pathname === "\/api\/v1\/subscriptions"/);
  assert.match(source, /url\.pathname === "\/api\/v1\/purchases"/);
  assert.match(source, /FROM subscriptions WHERE merchant_id=\?/);
  assert.match(source, /FROM purchase_records WHERE merchant_id=\?/);
});

test("replayed authorised UPI partner events retry idempotent fulfilment", () => {
  const start=source.indexOf('/api/providers/upi-partner/webhook');
  const route=source.slice(start,start+5200);
  assert.match(route,/tx.status==="verified" && tx.provider_reference===providerReference/);
  assert.match(route,/fulfillVerifiedTransaction\(env,transactionId\)/);
  assert.match(route,/INSERT OR IGNORE INTO provider_events/);
});

test("hosted checkout is served from static assets and shows pending until provider confirmation", async () => {
  const checkout = await readFile(new URL("../../dashboard/checkout.html", import.meta.url), "utf8");
  assert.match(source, /url\.pathname\.startsWith\("\/checkout\/"\)/);
  assert.match(source, /url\.pathname\.startsWith\("\/api\/pay\/status\/"\)/);
  assert.match(checkout, /Create payment request/);
  assert.match(checkout, /Payment is not complete when you open or return from a UPI app/);
  assert.match(checkout, /fulfillment_status==="fulfilled"/);
});
test("merchant dashboard includes universal offer and subscription management", async () => {
  const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
  assert.match(dashboard, /id="createOffer"/);
  assert.match(dashboard, /api\("\/api\/v1\/offers"\)/);
  assert.match(dashboard, /function renderSubscriptions/);
  assert.match(dashboard, /\/checkout\//);
});

test("customer entitlement lookup is authenticated, merchant-scoped and expiry-aware", () => {
  assert.match(source, /url\.pathname === "\/api\/v1\/customer-entitlements"/);
  assert.match(source, /expires_at>datetime\('now'\)/);
  assert.match(source, /WHERE " \+ clauses\.join/);
  assert.match(source, /active_subscription_count/);
});

test("authorised UPI partner webhook requires raw-body HMAC and settled status before verification", () => {
  const i=source.indexOf('/api/providers/upi-partner/webhook');
  const route=source.slice(i,i+5200);
  assert.match(route,/UPI_PROVIDER_WEBHOOK_SECRET/);
  assert.match(route,/verifyHmacSha256Hex\(secret,rawBody,signature\)/);
  assert.match(route,/payment\.status!=="settled"/);
  assert.match(route,/amount_minor/);
  assert.match(route,/status='verified'/);
  assert.match(route,/provider='upi_partner'/);
});
test("subscription renewals extend from the latest active expiry and merchant can cancel", () => {
  assert.match(source,/COALESCE\(\(SELECT MAX\(expires_at\) FROM subscriptions/);
  assert.match(source,/subscription\.cancelled/);
  assert.match(source,/status='cancelled'.*expires_at>datetime\('now'\)/);
});
test("fulfilment is claimed atomically to avoid duplicate purchase audit events", () => {
  assert.match(source,/const claimed=results\[results\.length-1\]\?\.meta\?\.changes===1/);
  assert.match(source,/already_fulfilled:!claimed/);
});

test("subscription fulfilment inserts a first subscription without requiring an existing row and extends renewals", () => {
  assert.match(source,/INSERT OR IGNORE INTO subscriptions .*SELECT \?,\?,\?,\?,\?,\?/);
  assert.match(source,/COALESCE\(\(SELECT MAX\(expires_at\) FROM subscriptions/);
  assert.match(source,/renewalFilter/);
});
test("wallet top-ups and digital goods are held for manual fulfilment review", () => {
  assert.match(source,/row\.kind==="wallet_topup" \|\| row\.kind==="digital_product"/);
  assert.match(source,/requires_review:needsReview/);
});
test("paid bookings are created after verified fulfilment and merchant scoped for management", () => {
  assert.match(source,/INSERT OR IGNORE INTO booking_reservations/);
  assert.match(source,/url\.pathname === "\/api\/v1\/bookings"/);
  assert.ok(source.includes('"booking."+action'));
  assert.ok(source.includes('"booking."+action'));
  assert.match(source,/WHERE id=\? AND merchant_id=\?/);
});
test("provider payment references are unique and public checkout exposes offer metadata", async () => {
  const schema=await readFile(new URL("../schema.sql",import.meta.url),"utf8");
  const migration=await readFile(new URL("../migrations/0006_booking_and_provider_reference.sql",import.meta.url),"utf8");
  assert.match(schema,/idx_transactions_provider_reference/);
  assert.match(migration,/CREATE UNIQUE INDEX/);
  assert.match(source,/o\.kind AS offer_kind/);
});

test("dashboard and hosted checkout inline scripts compile", async () => {
  const dashboard=await readFile(new URL("../../dashboard/index.html",import.meta.url),"utf8");
  const checkout=await readFile(new URL("../../dashboard/checkout.html",import.meta.url),"utf8");
  const admin=await readFile(new URL("../../dashboard/admin.html",import.meta.url),"utf8");
  const extract=html=>[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]);
  for(const [label,script] of [["dashboard",extract(dashboard)[0]],["checkout",extract(checkout)[0]],["admin",extract(admin)[0]]]) { try { new Function(script); } catch(e) { throw new Error(label+" inline script: "+e.message); } }
});

test("digital product delivery confirmation is merchant-scoped, status-checked and audited", () => {
  assert.match(source,/url\.pathname\.endsWith\("\/mark-delivered"\)/);
  assert.match(source,/kind!=="digital_product"/);
  assert.match(source,/digital_product\.delivered/);
  assert.match(source,/status='review'/);
});

test("refund requests are full-amount merchant-scoped and require verified source transactions", async () => {
  assert.match(source,/url\.pathname === "\/api\/v1\/refunds"/);
  assert.match(source,/tx\.status!=="verified"/);
  assert.match(source,/A refund request already exists/);
  const refundSchema=await readFile(new URL("../schema.sql",import.meta.url),"utf8");
  const refundMigration=await readFile(new URL("../migrations/0007_refund_requests.sql",import.meta.url),"utf8");
  assert.match(refundSchema,/transaction_id TEXT NOT NULL UNIQUE/);
  assert.match(refundMigration,/CREATE TABLE IF NOT EXISTS refund_requests/);
});
test("refund approval never marks a transaction refunded; only signed settled partner events do", () => {
  assert.match(source,/approved_waiting_provider/);
  assert.match(source,/payload\.event==="refund\.success"/);
  assert.match(source,/payment\.status==="settled"/);
  assert.match(source,/SET status='refunded'/);
  assert.match(source,/payment\.refunded/);
});
test("refund administration is admin-authenticated and auditable", () => {
  assert.match(source,/url\.pathname === "\/api\/admin\/refunds"/);
  assert.match(source,/refund\."\+action/);
  assert.match(source,/actor,action,resource_type,resource_id,metadata_json/);
});

test("gateway application submission requires a verified session and records an audit event", () => {
  assert.match(source, /url\.pathname === "\/api\/applications"/);
  assert.match(source, /getVerifiedSession\(request, env\)/);
  assert.match(source, /INSERT INTO gateway_applications/);
  assert.match(source, /gateway_application\.submitted/);
  assert.match(source, /url\.pathname === "\/api\/merchant\/applications"/);
});
test("gateway application admin queue is protected and decisions create only pending merchant access", async () => {
  assert.match(source, /url\.pathname === "\/api\/admin\/applications"/);
  assert.match(source, /gateway_application\."\+decision/);
  assert.match(source, /merchant_access: decision === "approved" \? "pending_admin_approval" : null/);
  assert.match(source, /api_key_issued: false/);
  assert.match(source, /status IN \('submitted','under_review','more_info_required'\)/);
  const migration = await readFile(new URL("../migrations/0009_gateway_applications.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS gateway_applications/);
  assert.match(migration, /idx_gateway_applications_status/);
});

test("admin overview, health and audit endpoints are protected and return authoritative read-only data", () => {
  for (const route of ["/api/admin/overview", "/api/admin/health", "/api/admin/audit"]) {
    assert.ok(source.includes('url.pathname === "' + route + '"'), "missing protected admin route " + route);
  }
  assert.match(source, /applications_pending/);
  assert.match(source, /active_api_keys/);
  assert.match(source, /LEFT JOIN merchants m ON m.id=a.merchant_id/);
  assert.match(source, /authenticateAdmin\(request, env\)/);
});

test("legacy AppDeploy application import is admin-protected, bounded, idempotent and never issues keys", async () => {
  assert.match(source, /url\.pathname === "\/api\/admin\/legacy-applications\/import"/);
  assert.match(source, /items\.length > 500/);
  assert.match(source, /legacy_source_id/);
  assert.match(source, /api_keys_issued: 0/);
  assert.match(source, /const gatewayStatus = status === "approved" \? "provider_pending" : "not_configured"/);
  assert.match(source, /status === "approved"/);
  assert.match(source, /status='pending'/);
  const migration = await readFile(new URL("../migrations/0011_legacy_application_import.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS legacy_application_imports/);
  assert.match(migration, /legacy_source_id TEXT PRIMARY KEY/);
});
