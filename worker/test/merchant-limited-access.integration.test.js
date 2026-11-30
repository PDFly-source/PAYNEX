import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationAccess = await readFile(new URL("../migrations/0023_merchant_limited_dashboard_access.sql", import.meta.url), "utf8");
const migrationWorkspace = await readFile(new URL("../migrations/0024_merchant_limited_workspace_sandbox.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const merchantUi = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
const adminUi = await readFile(new URL("../../dashboard/admin.html", import.meta.url), "utf8");
const stagingWorkflow = await readFile(new URL("../../.github/workflows/deploy-v2-staging.yml", import.meta.url), "utf8");
const productionWorkflow = await readFile(new URL("../../.github/workflows/deploy-production.yml", import.meta.url), "utf8");

test("limited access grants are separately audited and do not approve merchants or issue keys", () => {
  assert.ok(migrationAccess.includes("CREATE TABLE IF NOT EXISTS merchant_limited_access"));
  assert.ok(migrationAccess.includes("granted_by TEXT NOT NULL"));
  assert.ok(migrationAccess.includes("revoked_by TEXT"));
  assert.ok(migrationAccess.includes("revoked_at TEXT"));
  assert.ok(!/UPDATE\s+merchants\s+SET\s+status\s*=\s*'active'/i.test(migrationAccess));
  assert.ok(!/INSERT\s+INTO\s+api_keys/i.test(migrationAccess));
});

test("limited storefront and sandbox checkout data are isolated from live transaction tables", () => {
  assert.ok(migrationWorkspace.includes("CREATE TABLE IF NOT EXISTS merchant_limited_workspace"));
  assert.ok(migrationWorkspace.includes("CREATE TABLE IF NOT EXISTS merchant_sandbox_checkouts"));
  assert.ok(migrationWorkspace.includes("environment TEXT NOT NULL DEFAULT 'sandbox' CHECK(environment='sandbox')"));
  assert.ok(migrationWorkspace.includes("('upi_qr','upi_intent','card','netbanking','wallet')"));
  assert.ok(!/INSERT\s+INTO\s+(transactions|orders|ledger_journals)/i.test(migrationWorkspace));
});

test("limited merchant routes require a verified session and an active non-revoked grant", () => {
  assert.ok(worker.includes("async function authenticateLimitedMerchant"));
  assert.ok(worker.includes("session?.user?.emailVerified !== true"));
  assert.ok(worker.includes("JOIN merchant_limited_access a ON a.merchant_id=m.id"));
  assert.ok(worker.includes("a.revoked_at IS NULL"));
  assert.ok(worker.includes('url.pathname.startsWith("/api/v1/limited/")'));
});

test("admin grant and revoke endpoints are behind the admin authentication gate", () => {
  const authGate = worker.indexOf("if (!adminAuth.ok) return json({ error: adminAuth.error }");
  const grantRoute = worker.indexOf("const limitedAccessRoute =");
  assert.ok(authGate >= 0 && grantRoute > authGate);
  assert.ok(worker.includes('"merchant.limited_access."+action'));
  assert.ok(worker.includes("A reason of at least 5 characters is required"));
});

test("sandbox simulation cannot mutate live payment, order, fulfilment or ledger state", () => {
  const routeStart = worker.indexOf('if (request.method === "POST" && url.pathname === "/api/v1/limited/sandbox-checkouts")');
  const routeEnd = worker.indexOf('if (request.method === "GET" && url.pathname === "/api/v1/limited/storefront")', routeStart);
  const route = worker.slice(routeStart, routeEnd);
  assert.ok(routeStart >= 0 && routeEnd > routeStart);
  assert.ok(route.includes("merchant_sandbox_checkouts"));
  assert.ok(!/UPDATE\s+(transactions|orders|payment_fulfillments|ledger_journals)/i.test(route));
  assert.ok(route.includes("Simulation only. No money was requested or moved"));
});

test("merchant portal exposes limited workspace and five sandbox payment method types", () => {
  assert.ok(merchantUi.includes('id="limitedWorkspace"'));
  assert.ok(merchantUi.includes("/api/v1/limited/profile"));
  assert.ok(merchantUi.includes("/api/v1/limited/storefront"));
  assert.ok(merchantUi.includes("/api/v1/limited/sandbox-checkouts"));
  for (const method of ["upi_qr","upi_intent","card","netbanking","wallet"]) assert.ok(merchantUi.includes('value="'+method+'"'));
});

test("admin portal offers grant and revoke limited access controls", () => {
  assert.ok(adminUi.includes("changeLimitedAccess"));
  assert.ok(adminUi.includes("/limited-access"));
  assert.ok(adminUi.includes("Grant limited access"));
  assert.ok(adminUi.includes("Revoke limited access"));
});

test("suspended merchants cannot authenticate in limited mode but admins can still revoke grants", () => {
  assert.ok(worker.includes("a.revoked_at IS NULL AND m.status<>'suspended'"));
  assert.ok(worker.includes('if (action === "grant" && merchant.status === "suspended")'));
  assert.ok(worker.includes('UPDATE merchant_limited_access SET revoked_by=?,revoked_at=datetime(\'now\')'));
});

test("guarded staging and production workflows include both additive limited-access migrations", () => {
  for (const workflow of [stagingWorkflow, productionWorkflow]) {
    assert.ok(workflow.includes("0023_merchant_limited_dashboard_access.sql"));
    assert.ok(workflow.includes("0024_merchant_limited_workspace_sandbox.sql"));
  }
  assert.ok(productionWorkflow.includes("release_confirmation == 'DEPLOY-PRODUCTION'"));
});
