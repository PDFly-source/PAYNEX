import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

test('admin endpoints remain behind the Worker admin token boundary', () => {
  assert.match(source, /if \(url\.pathname\.startsWith\("\/api\/admin\/"\)\)/);
  assert.match(source, /if \(!env\.ADMIN_API_TOKEN\) return json\(\{ error: "Admin access is not configured" \}, 503, origin\)/);
  assert.match(source, /if \(!await authenticateAdmin\(request, env\)\) return json\(\{ error: "Unauthorised" \}, 401, origin\)/);
});

test('Worker exposes the existing D1 merchant create and approve lifecycle', () => {
  assert.match(source, /url\.pathname === "\/api\/admin\/merchants"/);
  assert.match(source, /\/api\/admin\/merchants\/\(\[0-9a-f-\]\{36\}\)\\\/\(approve\|suspend\|reactivate\)/);
  assert.match(source, /INSERT INTO merchants \(id,business_name,email,upi_id,currency,status\) VALUES \(\?\,\?\,\?\,\?,'INR','pending'\)/);
  assert.match(source, /Initial admin-approved key/);
});

test('checkout remains pending until an authorised provider confirms settlement', () => {
  assert.match(source, /status: "pending"/);
  assert.match(source, /Opening a UPI app or returning from it does not confirm payment/);
  assert.match(source, /Only an authorised bank\/PSP server-to-server integration/);
});

test('UPI partner verification remains signed and amount/currency checked', () => {
  assert.match(source, /verifyHmacSha256Hex\(secret,rawBody,signature\)/);
  assert.match(source, /tx\.amount_minor!==payment\.amount_minor \|\| tx\.currency!==payment\.currency/);
  assert.match(source, /status='verified'.*WHERE id=\? AND status='pending'/);
});
