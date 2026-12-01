import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const admin = await readFile(new URL("../../dashboard/admin.html", import.meta.url), "utf8");

test("pending merchant archive is an authenticated admin-only route", () => {
  const route = worker.indexOf('const archiveMatch = url.pathname.match');
  const auth = worker.lastIndexOf("authenticateAdmin(request, env)", route);
  assert.ok(route > 0, "archive route exists");
  assert.ok(auth >= 0, "archive route is inside the admin-authenticated route block");
  assert.match(worker.slice(route, route + 2400), /status !== "pending"/);
  assert.match(worker.slice(route, route + 2400), /reason\.length < 10/);
});

test("pending merchant archive fails closed when live access or payment assets exist", () => {
  const route = worker.slice(worker.indexOf('const archiveMatch = url.pathname.match'), worker.indexOf('const match = url.pathname.match', worker.indexOf('const archiveMatch = url.pathname.match')));
  for (const table of ["merchant_limited_access", "api_keys", "transactions", "payment_links", "checkout_sessions", "merchant_provider_connections"]) {
    assert.ok(route.includes(table), "archive gate checks " + table);
  }
  assert.match(route, /UPDATE merchants SET status='suspended' WHERE id=\? AND status='pending'/);
  assert.match(route, /merchant\.pending_archived/);
  assert.match(route, /preserved_history:true/);
  assert.match(route, /env\.DB\.batch\(\[/);
  assert.match(route, /WHERE changes\(\)=1/);
  assert.match(route, /adminAuth\.email/);
});

test("admin dashboard exposes archive action only in pending queue and preserves archived history", () => {
  assert.match(admin, /data-action="archive-pending"/);
  assert.match(admin, /archived_pending\?'archived · pending'/);
  assert.match(admin, /History preserved · archived/);
  assert.match(admin, /gateway application and audit history/);
});

test("archive route matcher is valid JavaScript regex for the exact API path", () => {
  assert.match(worker, /url\.pathname\.match\(\/\^\\\/api\\\/admin\\\/merchants\\/);
});

test("archive mutation and audit entry are executed in one ordered D1 batch", () => {
  const route = worker.slice(worker.indexOf('const archiveMatch = url.pathname.match'), worker.indexOf('const match = url.pathname.match', worker.indexOf('const archiveMatch = url.pathname.match')));
  assert.ok(route.indexOf('env.DB.batch([') < route.indexOf('UPDATE merchants SET status='));
  assert.ok(route.indexOf('UPDATE merchants SET status=') < route.indexOf('INSERT INTO audit_logs'));
  assert.match(route, /archiveResults\[0\].*archiveResults\[1\]/s);
});
