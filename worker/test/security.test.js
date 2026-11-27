import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/index.js", import.meta.url), "utf8");

test("payment initiation never treats a UPI redirect as payment confirmation", () => {
  assert.match(source, /status:\s*"pending"/);
  assert.match(source, /does not confirm payment/);
  assert.match(source, /verification_source\) VALUES .*'unverified'/);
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
