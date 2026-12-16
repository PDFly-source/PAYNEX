import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const origin = "https://paynex-api-v2-staging.sbn50088.workers.dev";
const adminKey = "a1".repeat(32);
const merchantId = "2f7f7a91-c597-4bae-8956-f5c089a35cb4";
const deviceId = "11111111-2222-3333-4444-555555555555";
const disputeId = "99999999-8888-7777-6666-555555555555";

function createDb(canned = {}) {
  const log = [];
  return {
    log,
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) { statement.args = args; return statement; },
        async first() {
          log.push({ sql, args: statement.args });
          for (const [needle, value] of Object.entries(canned)) {
            if (sql.includes(needle)) return typeof value === "function" ? value(statement.args) : value;
          }
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: 1 };
          return null;
        },
        async all() {
          log.push({ sql, args: statement.args });
          for (const [needle, value] of Object.entries(canned)) {
            if (sql.includes(needle)) return { results: typeof value === "function" ? value(statement.args) : value };
          }
          return { results: [] };
        },
        async run() {
          log.push({ sql, args: statement.args });
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    }
  };
}

function env(DB, overrides = {}) {
  return { DB, APP_ENV: "staging", CORS_ORIGIN: origin, ADMIN_EMAIL: "admin@example.com", ADMIN_ACCESS_KEY: adminKey, ...overrides };
}

async function sessionCookie(DB) {
  const response = await worker.fetch(new Request(origin + "/api/admin/key-login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ key: adminKey })
  }), env(DB), {});
  assert.equal(response.status, 200);
  const cookie = response.headers.get("set-cookie") || "";
  return cookie.split(";")[0];
}

function call(DB, path, { method = "GET", cookie, body, envOverrides } = {}) {
  const headers = { origin, accept: "application/json" };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  return worker.fetch(new Request(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env(DB, envOverrides), {});
}

const writes = (db) => db.log.filter((entry) => /^\s*(insert|update|delete)/i.test(entry.sql) && !entry.sql.includes("rate_limits"));

test("premium modules refuse unauthenticated access", async () => {
  const db = createDb();
  for (const path of ["/api/admin/premium/summary", "/api/admin/premium/customers", "/api/admin/premium/settlements"]) {
    const response = await call(db, path);
    assert.equal(response.status, 401, path);
  }
  assert.equal(writes(db).length, 0);
});

test("customer creation validates input, writes once and audits the actor", async () => {
  const db = createDb({ "FROM merchants WHERE id=?": { id: merchantId, business_name: "OxigenDev", status: "active" } });
  const cookie = await sessionCookie(db);

  const invalid = await call(db, "/api/admin/premium/customers", { method: "POST", cookie, body: { merchant_id: "not-a-uuid", customer_ref: "AB" } });
  assert.equal(invalid.status, 400);

  const created = await call(db, "/api/admin/premium/customers", {
    method: "POST", cookie,
    body: { merchant_id: merchantId, customer_ref: "CUST-1001", display_name: "Test Buyer", email: "buyer@example.com" }
  });
  assert.equal(created.status, 201);
  const payload = await created.json();
  assert.equal(payload.customer_ref, "CUST-1001");

  const inserts = db.log.filter((entry) => entry.sql.includes("INSERT INTO merchant_customers"));
  assert.equal(inserts.length, 1);
  const audit = db.log.filter((entry) => entry.sql.includes("INSERT INTO audit_logs") && entry.args.includes("premium.customer.created"));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].args[1], merchantId);
  assert.ok(String(audit[0].args[2]).length > 0, "audit actor recorded");
});

test("product creation enforces the offer_catalog constraints", async () => {
  const db = createDb({ "FROM merchants WHERE id=?": { id: merchantId } });
  const cookie = await sessionCookie(db);
  const noDuration = await call(db, "/api/admin/premium/products", {
    method: "POST", cookie, body: { merchant_id: merchantId, kind: "subscription", title: "Monthly plan", amount_minor: 49900 }
  });
  assert.equal(noDuration.status, 400);
  const ok = await call(db, "/api/admin/premium/products", {
    method: "POST", cookie, body: { merchant_id: merchantId, kind: "subscription", title: "Monthly plan", amount_minor: 49900, duration_days: 30 }
  });
  assert.equal(ok.status, 201);
  assert.equal(db.log.filter((e) => e.sql.includes("INSERT INTO offer_catalog")).length, 1);
});

test("discount creation rejects bad codes and duplicate codes", async () => {
  const db = createDb({
    "FROM merchants WHERE id=?": { id: merchantId },
    "FROM merchant_discounts WHERE merchant_id=? AND code=?": { id: "existing" }
  });
  const cookie = await sessionCookie(db);
  const badCode = await call(db, "/api/admin/premium/discounts", { method: "POST", cookie, body: { merchant_id: merchantId, code: "x", kind: "percent", value: 10 } });
  assert.equal(badCode.status, 400);
  const duplicate = await call(db, "/api/admin/premium/discounts", { method: "POST", cookie, body: { merchant_id: merchantId, code: "SAVE10", kind: "percent", value: 10 } });
  assert.equal(duplicate.status, 409);
  assert.equal(db.log.filter((e) => e.sql.includes("INSERT INTO merchant_discounts")).length, 0);
});

test("support ticket opens with a first message and audits the action", async () => {
  const db = createDb({ "FROM merchants WHERE id=?": { id: merchantId } });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/support/tickets", {
    method: "POST", cookie, body: { merchant_id: merchantId, subject: "Refund question", message: "Please advise", priority: "high" }
  });
  assert.equal(response.status, 201);
  assert.equal(db.log.filter((e) => e.sql.includes("INSERT INTO support_tickets")).length, 1);
  assert.equal(db.log.filter((e) => e.sql.includes("INSERT INTO support_messages")).length, 1);
  assert.equal(db.log.filter((e) => e.args.includes("premium.support.ticket_opened")).length, 1);
});

test("dispute evidence is refused for an unknown dispute and never moves money", async () => {
  const db = createDb();
  const cookie = await sessionCookie(db);
  const response = await call(db, `/api/admin/premium/disputes/${disputeId}/evidence`, {
    method: "POST", cookie, body: { summary: "Customer provided bank statement" }
  });
  assert.equal(response.status, 404);
  const mutations = db.log.filter((e) => /UPDATE\s+transactions|UPDATE\s+orders|INSERT INTO ledger|UPDATE\s+payment_attempts/i.test(e.sql));
  assert.equal(mutations.length, 0);
});

test("device revocation requires the typed confirmation and is audited", async () => {
  const db = createDb({ "FROM localproof_devices WHERE id=?": { id: deviceId, merchant_id: merchantId, status: "active" } });
  const cookie = await sessionCookie(db);
  const refused = await call(db, `/api/admin/premium/devices/${deviceId}/revoke`, { method: "POST", cookie, body: {} });
  assert.equal(refused.status, 400);
  const done = await call(db, `/api/admin/premium/devices/${deviceId}/revoke`, { method: "POST", cookie, body: { confirm: "REVOKE" } });
  assert.equal(done.status, 200);
  const audit = db.log.filter((e) => e.args.includes("premium.device.revoked"));
  assert.equal(audit.length, 1);
  assert.equal(audit[0].args[1], merchantId);
});

test("UPI mandate creation is refused while no provider adapter is configured", async () => {
  const db = createDb();
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/mandates", {
    method: "POST", cookie, body: { merchant_id: merchantId, customer_ref: "CUST-1", umn: "abc@okhdfcbank", amount_minor: 19900, frequency: "monthly" }
  });
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.reason, "provider_not_configured");
  assert.equal(payload.rows_written, 0);
  assert.equal(db.log.filter((e) => e.sql.includes("INSERT INTO upi_mandates")).length, 0);
});

test("ticket replies accept both the message and body field names", async () => {
  const db = createDb({ "FROM support_tickets WHERE id": { id: "t1", merchant_id: merchantId, status: "open" } });
  const cookie = await sessionCookie(db);
  const res = await call(db, "/api/admin/premium/support/tickets/11111111-2222-3333-4444-555555555555/messages", {
    method: "POST", cookie, body: { body: "reply through the alias" }
  });
  assert.equal(res.status, 201);
  const inserted = db.log.filter((entry) => entry.sql.includes("INSERT INTO support_messages"));
  assert.equal(inserted.length, 1);
  assert.ok(JSON.stringify(inserted[0].args).includes("reply through the alias"));
});

test("dispute detail exposes the evidence history without touching payment state", async () => {
  const evidence = JSON.stringify({ entries: [{ summary: "first", reference: null, submitted_by: "admin", submitted_at: "2026-12-12T00:00:00Z" }] });
  const db = createDb({ "FROM payment_disputes WHERE id": { id: disputeId, merchant_id: merchantId, status: "submitted", evidence_json: evidence } });
  const cookie = await sessionCookie(db);
  const res = await call(db, "/api/admin/premium/disputes/" + disputeId, { cookie });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.evidence.length, 1);
  assert.equal(payload.evidence[0].summary, "first");
  assert.equal(payload.payment_state_unchanged, true);
  assert.equal(writes(db).length, 0, "reading a dispute must not write");
});

test("a refused mandate creation is still audited for the security trail", async () => {
  const db = createDb();
  const cookie = await sessionCookie(db);
  const res = await call(db, "/api/admin/premium/mandates", {
    method: "POST",
    cookie,
    body: { merchant_id: merchantId, customer_ref: "CUST-1", amount_minor: 50000, frequency: "monthly" }
  });
  assert.equal(res.status, 503);
  const refused = db.log.filter((entry) => entry.sql.includes("INSERT INTO audit_logs") && JSON.stringify(entry.args).includes("premium.mandate.refused"));
  assert.equal(refused.length, 1, "a refused privileged action must leave an audit row");
  assert.equal(db.log.filter((entry) => /INSERT INTO upi_mandates/i.test(entry.sql)).length, 0);
});

test("loyalty adjustments cannot push a balance negative and never create stored value", async () => {
  const db = createDb({
    "FROM merchants WHERE id=?": { id: merchantId },
    "FROM loyalty_accounts WHERE merchant_id=? AND customer_ref=?": { points_balance: 40 }
  });
  const cookie = await sessionCookie(db);
  const negative = await call(db, "/api/admin/premium/loyalty", {
    method: "POST", cookie, body: { merchant_id: merchantId, customer_ref: "CUST-1", delta_points: -100, reason: "correction" }
  });
  assert.equal(negative.status, 409);
  const earn = await call(db, "/api/admin/premium/loyalty", {
    method: "POST", cookie, body: { merchant_id: merchantId, customer_ref: "CUST-1", delta_points: 25, reason: "repeat purchase" }
  });
  assert.equal(earn.status, 200);
  const payload = await earn.json();
  assert.equal(payload.points_balance, 65);
  assert.equal(payload.stored_value, false);
});

test("settlement tracker states the no-custody policy and does not claim bank verification", async () => {
  const db = createDb({
    "FROM transactions GROUP BY status": [{ status: "pending", n: 2, total_minor: 3000 }],
    "FROM reconciliation_cases GROUP BY status": [{ status: "open", reason_code: "pending_confirmation_timeout", n: 2 }]
  });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/settlements", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.policy.paynex_holds_funds, false);
  assert.equal(payload.policy.ledger_equals_bank_balance, false);
  assert.equal(payload.policy.bank_verified_supported, false);
});

test("no premium module route can write to payment, order or ledger tables", async () => {
  const db = createDb({
    "FROM merchants WHERE id=?": { id: merchantId },
    "FROM localproof_devices WHERE id=?": { id: deviceId, merchant_id: merchantId, status: "active" },
    "FROM loyalty_accounts WHERE merchant_id=? AND customer_ref=?": { points_balance: 5 }
  });
  const cookie = await sessionCookie(db);
  await call(db, "/api/admin/premium/customers", { method: "POST", cookie, body: { merchant_id: merchantId, customer_ref: "CUST-2" } });
  await call(db, `/api/admin/premium/devices/${deviceId}/revoke`, { method: "POST", cookie, body: { confirm: "REVOKE" } });
  await call(db, "/api/admin/premium/loyalty", { method: "POST", cookie, body: { merchant_id: merchantId, customer_ref: "CUST-2", delta_points: 10, reason: "test" } });
  const forbidden = db.log.filter((entry) => /(INSERT|UPDATE|DELETE)[^;]*\b(transactions|orders|payment_attempts|payment_links|ledger_journals|ledger_entries|merchant_payment_confirmations)\b/i.test(entry.sql));
  assert.deepEqual(forbidden.map((entry) => entry.sql), []);
});

test("premium integer fields reject fractional and unsafe numeric values", async () => {
  const db = createDb({ "FROM merchants WHERE id=?": { id: merchantId } });
  const cookie = await sessionCookie(db);

  const fractionalProduct = await call(db, "/api/admin/premium/products", {
    method: "POST", cookie,
    body: { merchant_id: merchantId, kind: "product", title: "Test item", amount_minor: 100.5 }
  });
  assert.equal(fractionalProduct.status, 400);

  const unsafeProduct = await call(db, "/api/admin/premium/products", {
    method: "POST", cookie,
    body: { merchant_id: merchantId, kind: "product", title: "Test item", amount_minor: Number.MAX_SAFE_INTEGER + 1 }
  });
  assert.equal(unsafeProduct.status, 400);

  const fractionalDiscount = await call(db, "/api/admin/premium/discounts", {
    method: "POST", cookie,
    body: { merchant_id: merchantId, code: "HALF", kind: "fixed", value: 1.5 }
  });
  assert.equal(fractionalDiscount.status, 400);

  assert.equal(db.log.filter((entry) => entry.sql.includes("INSERT INTO offer_catalog")).length, 0);
  assert.equal(db.log.filter((entry) => entry.sql.includes("INSERT INTO merchant_discounts")).length, 0);
});

test("premium discount optional integer limits reject fractional and unsafe values", async () => {
  const db = createDb({ "FROM merchants WHERE id=?": { id: merchantId } });
  const cookie = await sessionCookie(db);
  for (const body of [
    { merchant_id: merchantId, code: "MINHALF", kind: "fixed", value: 10, min_amount_minor: 10.5 },
    { merchant_id: merchantId, code: "MAXHALF", kind: "fixed", value: 10, max_redemptions: 2.5 },
    { merchant_id: merchantId, code: "MINBIG", kind: "fixed", value: 10, min_amount_minor: Number.MAX_SAFE_INTEGER + 1 },
    { merchant_id: merchantId, code: "MAXBIG", kind: "fixed", value: 10, max_redemptions: Number.MAX_SAFE_INTEGER + 1 }
  ]) {
    const response = await call(db, "/api/admin/premium/discounts", { method: "POST", cookie, body });
    assert.equal(response.status, 400);
  }
  assert.equal(db.log.filter((entry) => entry.sql.includes("INSERT INTO merchant_discounts")).length, 0);
});

// ---------------------------------------------------------------------------
// Read-only owner resources added for the 11 previously empty workspace routes.
// They must never mutate data, must never expose key material, and must stay
// behind admin authentication.
// ---------------------------------------------------------------------------
const readOnlyResources = ["links", "collection", "checkout", "keys", "recovery", "exports", "tax"];

test("read-only owner resources refuse unauthenticated access", async () => {
  const db = createDb();
  for (const resource of readOnlyResources) {
    const response = await call(db, `/api/admin/premium/${resource}`);
    assert.equal(response.status, 401, resource);
  }
  assert.equal(writes(db).length, 0);
});

test("payment link inventory is read-only and filters by status", async () => {
  const db = createDb({
    "FROM payment_links l": [{ id: "link-1", title: "Invoice 12", amount_minor: 150000, status: "active" }]
  });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/links?status=active", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.links.length, 1);
  assert.equal(writes(db).length, 0);
  const listQuery = db.log.find((entry) => entry.sql.includes("FROM payment_links l") && entry.sql.includes("ORDER BY"));
  assert.ok(listQuery.args.includes("active"), "status filter is bound as a parameter");
});

test("personal collection view states that PAYNEX never holds funds", async () => {
  const db = createDb({
    "FROM personal_collection_profiles p": [{ merchant_id: merchantId, upi_id: "merchant@upi", enabled: 1 }]
  });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/collection", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.profiles.length, 1);
  assert.equal(payload.policy.paynex_holds_funds, false);
  assert.equal(payload.policy.bank_verified_supported, false);
  assert.equal(writes(db).length, 0);
});

test("api key inventory never selects or returns key material", async () => {
  const db = createDb({ "FROM api_keys k": [{ id: "key-1", label: "Owner key", revoked_at: null }] });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/keys", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.keys.length, 1);
  const keyQuery = db.log.find((entry) => entry.sql.includes("FROM api_keys k"));
  assert.ok(!keyQuery.sql.includes("key_hash"), "key hash must never be selected");
  assert.ok(!JSON.stringify(payload).includes("key_hash"));
  assert.equal(writes(db).length, 0);
});

test("recovery view reads sweep runs without mutating payment state", async () => {
  const db = createDb({ "FROM personal_sweep_runs r": [{ id: "run-1", status: "completed", matched: 2 }] });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/recovery", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.runs.length, 1);
  assert.equal(writes(db).length, 0);
});

test("export inventory is audited but never writes business data", async () => {
  const db = createDb({ "SELECT COUNT(*) AS n FROM": { n: 7 } });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/exports", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(payload.datasets.length >= 8);
  const audit = db.log.filter((entry) => entry.sql.includes("INSERT INTO audit_logs") && entry.args.includes("premium.exports.inspect"));
  assert.equal(audit.length, 1);
  assert.equal(writes(db).filter((entry) => !entry.sql.includes("audit_logs")).length, 0);
});

test("tax view is bookkeeping only and read-only", async () => {
  const db = createDb({ "FROM billing_invoices": [{ status: "open", n: 1, total_minor: 49900 }] });
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/tax", { cookie });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.commission_ledger.total_minor, 0);
  assert.match(payload.note, /not a tax filing/i);
  assert.equal(writes(db).length, 0);
});

test("unknown premium resource still returns 404", async () => {
  const db = createDb();
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/does-not-exist", { cookie });
  assert.equal(response.status, 404);
});

test("backup status is read-only, honest and never returns artefacts", async () => {
  const db = createDb();
  const cookie = await sessionCookie(db);
  const response = await call(db, "/api/admin/premium/backup", { cookie });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.in_app_backup, false);
  assert.equal(body.in_app_restore, false);
  assert.equal(body.operator_managed, true);
  assert.equal(body.runbook, "docs/ROLLBACK-RUNBOOK-v1.0.0.md");
  assert.ok(Array.isArray(body.operator_actions) && body.operator_actions.length === 3);
  assert.ok(body.exportable_datasets && typeof body.exportable_datasets.audit_logs === "number");
  const serialised = JSON.stringify(body);
  assert.ok(!serialised.includes("https://"), "no download URLs");
  for (const key of Object.keys(body)) {
    assert.ok(!/file|url|token|password|secret/i.test(key), "no artefact key: " + key);
  }
  assert.equal(writes(db).length, 0);
});
