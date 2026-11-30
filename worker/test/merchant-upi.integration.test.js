import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

function createDb() {
  const state = { upi_id: "", upi_account_type: "personal", upi_ownership_verified: 0, business_name: "Test Merchant", currency: "INR" };
  return {
    state,
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: 1 };
          if (sql.includes("SELECT k.merchant_id FROM api_keys")) return { merchant_id: "merchant-test" };
          if (sql.includes("SELECT upi_id,upi_account_type,upi_ownership_verified,business_name,currency FROM merchants")) {
            return { upi_id: state.upi_id, upi_account_type: state.upi_account_type, upi_ownership_verified: state.upi_ownership_verified, business_name: state.business_name, currency: state.currency };
          }
          return null;
        },
        async run() {
          if (sql.includes("UPDATE merchants SET upi_id=?,upi_account_type=?,upi_ownership_verified=0")) {
            state.upi_id = values[0];
            state.upi_account_type = values[1]; state.upi_ownership_verified = 0;
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 1 } };
        },
        async all() { return { results: [] }; }
      };
      return statement;
    }
  };
}

const envFor = DB => ({
  DB,
  CORS_ORIGIN: "https://pdfly-source.github.io",
  APP_ENV: "staging"
});

test("authenticated merchant UPI save persists both fields and GET returns them", async () => {
  const DB = createDb();
  const env = envFor(DB);
  const post = await worker.fetch(new Request(
    "https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/merchant/upi",
    {
      method: "POST",
      headers: {
        origin: "https://pdfly-source.github.io",
        "x-api-key": "test-api-key",
        "content-type": "application/json"
      },
      body: JSON.stringify({ upi_id: "merchant@bank", account_type: "business" })
    }
  ), env, {});

  assert.equal(post.status, 200);
  const saved = await post.json();
  assert.equal(saved.upi_id_configured, true);
  assert.equal(saved.account_type, "business");
  assert.equal(DB.state.upi_id, "merchant@bank");
  assert.equal(DB.state.upi_account_type, "business");

  const get = await worker.fetch(new Request(
    "https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/merchant/upi",
    {
      method: "GET",
      headers: {
        origin: "https://pdfly-source.github.io",
        "x-api-key": "test-api-key"
      }
    }
  ), env, {});

  assert.equal(get.status, 200);
  const profile = await get.json();
  assert.equal(profile.upi_id, "merchant@bank");
  assert.equal(profile.account_type, "business");
  assert.equal(profile.ownership_verified, false);
  assert.equal(profile.collection_mode, "upi_intent_unverified");
});

test("merchant UPI profile endpoints reject unauthenticated reads and writes", async () => {
  const env = envFor(createDb());
  for (const request of [
    new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/merchant/upi"),
    new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/merchant/upi", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ upi_id: "merchant@bank", account_type: "business" })
    })
  ]) {
    const response = await worker.fetch(request, env, {});
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, "Unauthorised");
  }
});

test("merchant UPI save rejects malformed VPAs without changing stored profile", async () => {
  const DB = createDb();
  const env = envFor(DB);
  const response = await worker.fetch(new Request(
    "https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/merchant/upi",
    {
      method: "POST",
      headers: {
        origin: "https://pdfly-source.github.io",
        "x-api-key": "test-api-key",
        "content-type": "application/json"
      },
      body: JSON.stringify({ upi_id: "not-a-vpa", account_type: "business" })
    }
  ), env, {});

  assert.equal(response.status, 400);
  assert.equal(DB.state.upi_id, "");
  assert.equal(DB.state.upi_account_type, "personal");
});
