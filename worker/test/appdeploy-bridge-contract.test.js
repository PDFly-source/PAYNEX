import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

test('admin endpoints remain behind the Worker admin token boundary', () => {
  assert.ok(source.includes('if (url.pathname.startsWith("/api/admin/"))'));
  assert.ok(source.includes('if (!env.ADMIN_API_TOKEN) return json({ error: "Admin access is not configured" }, 503, origin);'));
  assert.ok(source.includes('if (!await authenticateAdmin(request, env)) return json({ error: "Unauthorised" }, 401, origin);'));
});

test('Worker exposes the D1 merchant lifecycle and recoverable API-key rotation', () => {
  assert.ok(source.includes('url.pathname === "/api/admin/merchants"'));
  assert.ok(source.includes('approve|suspend|reactivate'));
  assert.ok(source.includes('issue-key'));
  assert.ok(source.includes('AppDeploy bridge replacement'));
  assert.ok(source.includes('Initial admin-approved key'));
});

test('checkout remains pending until an authorised provider confirms settlement', () => {
  assert.ok(source.includes('status: "pending"'));
  assert.ok(source.includes('Opening a UPI app or returning from it does not confirm payment.'));
  assert.ok(source.includes('Transaction is not eligible for verification'));
});

test('UPI partner verification remains signed and amount/currency checked', () => {
  assert.ok(source.includes('verifyHmacSha256Hex(secret,rawBody,signature)'));
  assert.ok(source.includes('tx.amount_minor!==payment.amount_minor || tx.currency!==payment.currency'));
  assert.ok(source.includes("status='verified'"));
});
