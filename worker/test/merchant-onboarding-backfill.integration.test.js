import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0027_backfill_merchant_mode_onboarding.sql", import.meta.url), "utf8");

test("legacy merchant profiles backfill missing applicant onboarding rows", () => {
  assert.ok(migration.includes("INSERT INTO merchant_mode_onboarding"));
  assert.ok(migration.includes("FROM merchants"));
  assert.ok(migration.includes("lower(trim(email))"));
});

test("backfill preserves applicant choices and never grants UPI ownership", () => {
  assert.ok(migration.includes("ON CONFLICT(applicant_email) DO UPDATE"));
  assert.ok(migration.includes("merchant_mode_onboarding.upi_id IS NULL"));
  assert.ok(migration.includes("'pending_review'"));
  assert.ok(!/upi_ownership_verified\s*=\s*1/i.test(migration));
  assert.ok(!/upi_review_status\s*=\s*'approved'/i.test(migration));
});

test("multiple legacy merchants for one email are deterministic", () => {
  assert.ok(migration.includes("ROW_NUMBER() OVER"));
  assert.ok(migration.includes("PARTITION BY lower(trim(email))"));
});
