import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.cwd();
const pages = ['docs/index.html', 'docs/dashboard/index.html', 'docs/docs/index.html', 'docs/admin/index.html', 'docs/merchant/index.html'];
// Worker-served surfaces: same syntax and responsiveness guarantees as the public site.
const workerPages = ['dashboard/admin.html', 'dashboard/workspace.html', 'dashboard/v2-payments.html', 'dashboard/personal.html', 'dashboard/checkout.html', 'dashboard/pay.html', 'dashboard/index.html'];
const failures = [];
for (const relative of pages) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) { failures.push('Missing page: ' + relative); continue; }
  const html = fs.readFileSync(file, 'utf8');
  if (!/<title>[^<]+<\/title>/i.test(html)) failures.push(relative + ': missing title');
  if (!/<meta name="viewport"/i.test(html)) failures.push(relative + ': missing responsive viewport');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  for (let i = 0; i < scripts.length; i++) {
    try { new vm.Script(scripts[i][1], { filename: relative + '#script-' + (i + 1) }); }
    catch (error) { failures.push(relative + ': JavaScript parse error: ' + error.message); }
  }
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const match of html.matchAll(/href="#([^"]+)"/g)) if (!ids.has(match[1])) failures.push(relative + ': broken in-page link #' + match[1]);
}
for (const relative of workerPages) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) { failures.push('Missing Worker page: ' + relative); continue; }
  const html = fs.readFileSync(file, 'utf8');
  if (!/<title>[^<]+<\/title>/i.test(html)) failures.push(relative + ': missing title');
  if (!/<meta name="viewport"/i.test(html)) failures.push(relative + ': missing responsive viewport');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  for (let i = 0; i < scripts.length; i++) {
    try { new vm.Script(scripts[i][1], { filename: relative + '#script-' + (i + 1) }); }
    catch (error) { failures.push(relative + ': JavaScript parse error: ' + error.message); }
  }
}
const workspace = fs.readFileSync(path.join(root, 'dashboard/workspace.html'), 'utf8');
for (const expected of ['Premium Workspace', '/api/admin/key-login', '/api/admin/overview', 'Settlement & Payout Tracker', 'UPI Mandate & Autopay', 'Fraud Review Queue', 'Compliance & KYC Vault', 'Multi-Store & Branch Manager', 'Customer Loyalty & Rewards', 'Tax & Financial Insights', 'Payment Recovery & Reminders']) {
  if (!workspace.includes(expected)) failures.push('Premium workspace missing required module or capability: ' + expected);
}
if (/sk_test|sk_live|api_key\s*[:=]\s*["'][A-Za-z0-9]{16,}/.test(workspace)) failures.push('Premium workspace must not embed credentials');
const landing = fs.readFileSync(path.join(root, 'docs/index.html'), 'utf8');
for (const expected of ['menuToggle', 'mobilePanel', '/health', './merchant/', './docs/', './admin/']) if (!landing.includes(expected)) failures.push('Public website missing expected feature: ' + expected);
const dashboard = fs.readFileSync(path.join(root, 'docs/dashboard/index.html'), 'utf8');
for (const expected of ['Merchant Portal', 'paynex-api.sbn50088.workers.dev/dashboard']) if (!dashboard.includes(expected)) failures.push('Legacy dashboard route missing secure merchant redirect: ' + expected);
const admin = fs.readFileSync(path.join(root, 'docs/admin/index.html'), 'utf8');
for (const expected of ['Admin Portal', 'paynex-api.sbn50088.workers.dev/admin']) if (!admin.includes(expected)) failures.push('Admin portal missing secure workspace entry: ' + expected);
if (admin.includes('paynex-api-v2-staging.sbn50088.workers.dev')) failures.push('Admin portal must not redirect users to staging');
const merchant = fs.readFileSync(path.join(root, 'docs/merchant/index.html'), 'utf8');
for (const expected of ['Merchant Portal', 'paynex-api.sbn50088.workers.dev/dashboard']) if (!merchant.includes(expected)) failures.push('Merchant portal missing production workspace entry: ' + expected);
if (merchant.includes('paynex-api-v2-staging.sbn50088.workers.dev')) failures.push('Merchant portal must not redirect users to staging');
const docs = fs.readFileSync(path.join(root, 'docs/docs/index.html'), 'utf8');
if (!docs.includes('pending until authorised provider confirmation')) failures.push('API docs missing provider-confirmation safety notice');
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log('PAYNEX Pages validation passed: ' + (pages.length + workerPages.length) + ' pages, inline JavaScript syntax, responsive metadata and navigation checks.');
