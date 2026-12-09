import test from "node:test";
import assert from "node:assert/strict";
import {
  checkLinkUsable,
  isPublicToken,
  newPublicToken,
  publicOrderView,
  validateCheckoutLinkInput
} from "../src/public-link.js";
import { handlePublicCheckoutRequest } from "../src/personal-checkout.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

/** A scripted stand-in for the D1 binding. Matches on SQL substrings. */
function fakeDb({ first, run, all } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const entry = { sql, args: [] };
      calls.push(entry);
      const api = {
        bind(...args) {
          entry.args = args;
          return api;
        },
        async first() {
          return first ? first(sql, entry.args) : null;
        },
        async run() {
          return run ? run(sql, entry.args) : { meta: { changes: 1 } };
        },
        async all() {
          return all ? all(sql, entry.args) : { results: [] };
        }
      };
      return api;
    },
    async batch(statements) {
      return statements.map(() => ({ meta: { changes: 1 } }));
    }
  };
}

const usableLink = {
  id: "link-1",
  merchant_id: "merchant-1",
  token: "a".repeat(48),
  label: "Invoice 1042",
  base_amount_minor: 25000,
  customer_ref: "self-test",
  note: "order 1234",
  enabled: 1,
  max_uses: 1,
  uses: 0,
  expires_at: null
};

test("public checkout ignores non-public routes", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/orders");
  const result = await handlePublicCheckoutRequest(request, { DB: fakeDb() }, "*", json);
  assert.equal(result, null);
});

test("public tokens are long, random and URL safe", () => {
  const token = newPublicToken();
  assert.equal(token.length, 48);
  assert.match(token, /^[a-f0-9]{48}$/);
  assert.equal(isPublicToken(token), true);
  assert.equal(isPublicToken(newPublicToken()), true);
  assert.notEqual(token, newPublicToken());
  assert.equal(isPublicToken("short"), false);
  assert.equal(isPublicToken(undefined), false);
});

test("link input requires a whole rupee amount", () => {
  const parsed = validateCheckoutLinkInput({ amount_minor: 25000, customer_ref: "self-test" });
  assert.equal(parsed.amountMinor, 25000);
  assert.equal(parsed.maxUses, 1);
  assert.equal(parsed.expiresAt, null);
  assert.throws(() => validateCheckoutLinkInput({ amount_minor: 25001, customer_ref: "self-test" }), /whole rupee/);
  assert.throws(() => validateCheckoutLinkInput({ amount_minor: 0, customer_ref: "self-test" }), /amount_minor/);
  assert.throws(() => validateCheckoutLinkInput({ amount_minor: 25000 }), /customer reference/);
  assert.throws(() => validateCheckoutLinkInput({ amount_minor: 25000, customer_ref: "self-test", max_uses: 0 }), /max_uses/);
  assert.throws(() => validateCheckoutLinkInput({ amount_minor: 25000, customer_ref: "self-test", max_uses: 1001 }), /max_uses/);
  assert.throws(() => validateCheckoutLinkInput({ amount_minor: 25000, customer_ref: "self-test", expires_at: "soon" }), /expires_at/);
});

test("a link stops working when disabled, exhausted or expired", () => {
  assert.equal(checkLinkUsable(null).reason, "link_not_found");
  assert.equal(checkLinkUsable({ ...usableLink, enabled: 0 }).reason, "link_disabled");
  assert.equal(checkLinkUsable({ ...usableLink, uses: 1 }).reason, "link_exhausted");
  assert.equal(checkLinkUsable({ ...usableLink, expires_at: "2020-01-01 00:00:00" }).reason, "link_expired");
  assert.equal(checkLinkUsable({ ...usableLink, expires_at: "2099-01-01T00:00:00Z" }).usable, true);
  assert.equal(checkLinkUsable(usableLink).usable, true);
});

test("the public order view exposes no internal identifiers", () => {
  const view = publicOrderView({
    id: "internal-order-id",
    merchant_id: "merchant-1",
    customer_ref: "self-test",
    observation_id: "obs-1",
    reference: "PCABC12345",
    status: "pending",
    base_amount_minor: 25000,
    payable_amount_minor: 25001,
    currency: "INR",
    expires_at: "2026-12-10 01:34:00"
  }, { upiIntent: "upi://pay?pa=x" });

  assert.equal(view.reference, "PCABC12345");
  assert.equal(view.payable_amount_minor, 25001);
  assert.equal(view.upi_intent, "upi://pay?pa=x");
  assert.equal(view.bank_verified, false);
  assert.equal(view.status_label, "Waiting for payment");
  for (const leaked of ["id", "merchant_id", "customer_ref", "observation_id"]) {
    assert.equal(leaked in view, false, `${leaked} must not be exposed`);
  }
});

test("the intent is withheld once the order is no longer payable", () => {
  const view = publicOrderView({ reference: "PC1", status: "confirmed", base_amount_minor: 100, payable_amount_minor: 101 }, { upiIntent: "upi://pay?pa=x" });
  assert.equal(view.upi_intent, null);
  assert.equal(view.status_label, "Payment confirmed by the owner");
});

test("unknown public checkout routes return 404", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/public/unknown");
  const result = await handlePublicCheckoutRequest(request, { DB: fakeDb() }, "*", json);
  assert.equal(result.status, 404);
});

test("a usable link previews its fixed amount and remaining uses", async () => {
  const request = new Request(`https://paynex.example/api/v1/personal/public/checkout/${usableLink.token}`);
  const result = await handlePublicCheckoutRequest(request, { DB: fakeDb({ first: () => usableLink }) }, "*", json);
  assert.equal(result.status, 200);
  const body = await result.json();
  assert.equal(body.available, true);
  assert.equal(body.base_amount_minor, 25000);
  assert.equal(body.uses_remaining, 1);
  assert.equal(body.bank_verified, false);
});

test("an exhausted link cannot preview or mint an order", async () => {
  const exhausted = { ...usableLink, uses: 1 };
  const preview = await handlePublicCheckoutRequest(
    new Request(`https://paynex.example/api/v1/personal/public/checkout/${exhausted.token}`),
    { DB: fakeDb({ first: () => exhausted }) }, "*", json
  );
  assert.equal(preview.status, 410);

  const created = await handlePublicCheckoutRequest(
    new Request(`https://paynex.example/api/v1/personal/public/checkout/${exhausted.token}/orders`, { method: "POST" }),
    { DB: fakeDb({ first: () => exhausted }) }, "*", json
  );
  assert.equal(created.status, 410);
  const body = await created.json();
  assert.equal(body.reason, "link_exhausted");
});

test("the last use is reserved atomically and released when the order is refused", async () => {
  const db = fakeDb({
    first: (sql) => {
      if (sql.includes("personal_collection_checkout_links")) return usableLink;
      if (sql.includes("personal_collection_profiles")) return { enabled: 1, allowlist_only: 1 };
      return null;
    },
    run: (sql) => {
      if (sql.includes("SET uses=uses+1")) return { meta: { changes: 1 } };
      return { meta: { changes: 1 } };
    }
  });
  const result = await handlePublicCheckoutRequest(
    new Request(`https://paynex.example/api/v1/personal/public/checkout/${usableLink.token}/orders`, { method: "POST" }),
    { DB: db }, "*", json
  );
  // The profile is enabled but the allowlist lookup returns null, so the order is refused.
  assert.equal(result.status, 403);
  const body = await result.json();
  assert.match(body.error, /allowlist/);
  const released = db.calls.some((call) => call.sql.includes("SET uses=max(uses-1,0)"));
  assert.equal(released, true, "a refused order must give the reserved use back");
});

test("a public order status is readable only through its token", async () => {
  const missing = await handlePublicCheckoutRequest(
    new Request("https://paynex.example/api/v1/personal/public/orders/" + "b".repeat(48)),
    { DB: fakeDb({ first: () => null }) }, "*", json
  );
  assert.equal(missing.status, 404);

  const found = await handlePublicCheckoutRequest(
    new Request("https://paynex.example/api/v1/personal/public/orders/" + "b".repeat(48)),
    {
      DB: fakeDb({
        first: (sql) => {
          if (sql.includes("personal_collection_public_orders")) return { order_id: "order-1", merchant_id: "merchant-1" };
          if (sql.includes("personal_collection_orders")) {
            return {
              id: "order-1", merchant_id: "merchant-1", reference: "PCXYZ", base_amount_minor: 25000,
              offset_paise: 1, payable_amount_minor: 25001, currency: "INR", status: "observed_paid",
              expires_at: "2026-12-10 01:34:00", observed_at: "2026-12-10 01:20:00", confirmed_at: null
            };
          }
          return null;
        }
      })
    }, "*", json
  );
  assert.equal(found.status, 200);
  const body = await found.json();
  assert.equal(body.order.reference, "PCXYZ");
  assert.equal(body.order.status, "observed_paid");
  assert.equal(body.order.upi_intent, null);
  assert.equal(body.bank_verified, false);
  assert.equal("merchant_id" in body.order, false);
});
