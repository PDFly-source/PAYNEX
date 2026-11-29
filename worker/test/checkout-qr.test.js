import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("hosted checkout renders the merchant-owned UPI intent as a local dynamic QR", async () => {
  const checkout=await readFile(new URL("../../dashboard/checkout.html",import.meta.url),"utf8");
  const qr=await readFile(new URL("../../dashboard/vendor/qrcode.min.js",import.meta.url),"utf8");
  const license=await readFile(new URL("../../dashboard/vendor/QRCODE-LICENSE.txt",import.meta.url),"utf8");
  assert.match(checkout,/src="\/vendor\/qrcode\.min\.js"/);
  assert.match(checkout,/new QRCode\(\$\("upiQr"\),\{text:d\.upi_intent/);
  assert.match(checkout,/upiQrPanel/);
  assert.ok(qr.length>10000);
  assert.match(license,/MIT License/);
  assert.doesNotMatch(checkout,/cdnjs|jsdelivr|qrserver\.com/i);
});

test("merchant UPI profile API returns ownership state and dashboard can save it", async () => {
  const worker=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
  const dashboard=await readFile(new URL("../../dashboard/index.html",import.meta.url),"utf8");
  assert.match(worker,/request\.method === "GET" && url\.pathname === "\/api\/v1\/merchant\/upi"/);
  assert.match(worker,/public_collection_eligible/);
  assert.match(worker,/upi_ownership_verified=0/);
  assert.match(dashboard,/id="powerUpiId"/);
  assert.match(dashboard,/id="powerUpiType"/);
  assert.match(dashboard,/id="powerStaticQrPanel"/);
  assert.match(dashboard,/new QRCode\(\$\("powerStaticQr"\),\{text:staticIntent/);
  assert.match(dashboard,/profile\.public_collection_eligible/);
  assert.match(dashboard,/id="powerDownloadQr"/);
  assert.match(dashboard,/paynex-merchant-upi-qr\.png/);
  assert.match(dashboard,/api\("\/api\/v1\/merchant\/upi"/);
});
