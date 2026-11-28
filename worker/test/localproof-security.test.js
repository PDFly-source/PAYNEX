import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const worker = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const migration = readFileSync(new URL("../migrations/0009_localproof_observations.sql", import.meta.url), "utf8");
const routeStart = worker.indexOf("// LocalProof routes are advisory-only.");
const routeEnd = worker.indexOf('if (url.pathname.startsWith("/api/admin/"))', routeStart);
assert.ok(routeStart >= 0 && routeEnd > routeStart, "LocalProof route block must exist");
const routes = worker.slice(routeStart, routeEnd);

test("LocalProof exposes merchant-scoped enrollment, device listing, observations and revocation", () => {
  for (const route of [
    "/api/localproof/devices/enroll",
    "/api/localproof/devices",
    "/api/localproof/observations"
  ]) assert.ok(routes.includes(route), `missing route ${route}`);
  assert.match(routes, /\/revoke/);
  assert.match(routes, /authenticate\(request, env\)/);
});

test("device events require P-256 ECDSA signature, timestamp and one-time nonce", () => {
  assert.match(worker, /namedCurve: "P-256"/);
  assert.match(worker, /ECDSA/);
  assert.match(routes, /x-localproof-signature/);
  assert.match(routes, /x-localproof-timestamp/);
  assert.match(routes, /expires_at>=unixepoch\(\)/);
  assert.match(routes, /used_at IS NULL/);
  assert.match(routes, /PAYNEX-LOCALPROOF-V1/);
});

test("observation ingestion is idempotent and stores only structured observations", () => {
  assert.match(migration, /UNIQUE\(device_id,event_uuid\)/);
  assert.match(routes, /INSERT INTO localproof_observations/);
  assert.match(routes, /canonical_payload_hash/);
  assert.match(routes, /utr_hash/);
  assert.doesNotMatch(routes, /notification_text|raw_notification|sender_phone/);
});

test("matching is advisory only and cannot verify or fulfil a payment", () => {
  assert.match(routes, /match_state='possible_match'/);
  assert.match(routes, /status='pending'/);
  assert.match(routes, /payment_verification:"not_verified"/);
  assert.match(routes, /fulfilment_triggered:false/);
  assert.doesNotMatch(routes, /UPDATE transactions SET status='verified'/);
  assert.doesNotMatch(routes, /fulfillVerifiedTransaction/);
  assert.doesNotMatch(routes, /enqueueVerifiedTransactionEvent/);
});

test("database records are merchant/device scoped and do not mutate payment state", () => {
  assert.match(migration, /merchant_id TEXT NOT NULL REFERENCES merchants/);
  assert.match(migration, /device_id TEXT NOT NULL REFERENCES localproof_devices/);
  assert.match(migration, /CHECK\(source='android_notification_observation'\)/);
  assert.match(migration, /CHECK\(match_state IN \('unmatched','possible_match','awaiting_bank_confirmation','ignored'\)\)/);
  assert.doesNotMatch(migration, /CREATE TRIGGER/i);
});

test("nonce issuance requires merchant API authentication and merchant-scoped device lookup", () => {
  assert.match(routes, /Valid active merchant API key required/);
  assert.match(routes, /WHERE id=\? AND merchant_id=\?/);
  assert.match(routes, /x-localproof-signature,x-localproof-timestamp/);
});
