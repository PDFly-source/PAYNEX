import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = process.cwd();
const pages = [
  "docs/index.html",
  "docs/dashboard/index.html",
  "docs/docs/index.html",
  "docs/admin/index.html",
  "docs/merchant/index.html"
];
const failures = [];
for (const relative of pages) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    failures.push(`Missing page: ${relative}`);
    continue;
  }
  const html = fs.readFileSync(file, "utf8");
  if (!/<title>[^<]+<\/title>/i.test(html)) failures.push(`${relative}: missing title`);
  if (!/<meta name="viewport"/i.test(html)) failures.push(`${relative}: missing responsive viewport`);
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  for (let i = 0; i < scripts.length; i++) {
    try { new vm.Script(scripts[i][1], { filename: `${relative}#script-${i + 1}` }); }
    catch (error) { failures.push(`${relative}: JavaScript parse error: ${error.message}`); }
  }
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const match of html.matchAll(/href="#([^"]+)"/g)) {
    if (!ids.has(match[1])) failures.push(`${relative}: broken in-page link #${match[1]}`);
  }
}
const landing = fs.readFileSync(path.join(root, "docs/index.html"), "utf8");
for (const expected of ["menuToggle", "mobilePanel", "/health", "./dashboard/", "./docs/", "./admin/", "./merchant/"]) {
  if (!landing.includes(expected)) failures.push(`Public website missing expected feature: ${expected}`);
}
const dashboard = fs.readFileSync(path.join(root, "docs/dashboard/index.html"), "utf8");
for (const expected of ["API_ORIGIN", "toggleKey", 'id="transactions"', 'id="payment-links"', 'id="analytics"']) {
  if (!dashboard.includes(expected)) failures.push(`Merchant dashboard missing expected feature: ${expected}`);
}
if (/localStorage|sessionStorage/.test(dashboard)) failures.push("Merchant dashboard must not persist API keys in browser storage");
if (!dashboard.includes('$("logout").addEventListener')) failures.push("Merchant dashboard missing disconnect handler");
const admin = fs.readFileSync(path.join(root, "docs/admin/index.html"), "utf8");
for (const expected of ["ADMIN CONTROL", "Approve + issue key", "paynex-api-v2-staging.sbn50088.workers.dev/admin"]) {
  if (!admin.includes(expected)) failures.push(`Admin portal missing expected feature: ${expected}`);
}
const merchantPortal = fs.readFileSync(path.join(root, "docs/merchant/index.html"), "utf8");
for (const expected of ["Merchant Portal", "API_ORIGIN", "paynex-api-v2-staging.sbn50088.workers.dev"]) {
  if (!merchantPortal.includes(expected)) failures.push(`Merchant portal missing expected feature: ${expected}`);
}
const docs = fs.readFileSync(path.join(root, "docs/docs/index.html"), "utf8");
if (!docs.includes("pending until authorised provider confirmation")) failures.push("API docs missing provider-confirmation safety notice");
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`PAYNEX Pages validation passed: ${pages.length} pages, inline JavaScript syntax, responsive metadata and navigation checks.`);
