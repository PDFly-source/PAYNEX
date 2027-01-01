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

test("H2: GET and POST /api/v1/merchant/upi are retired with 410 and zero writes", async () => {
  const DB = createDb();
  const env = envFor(DB);
  for (const method of ["GET", "POST"]) {
    const res = await worker.fetch(new Request(
      "https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/merchant/upi",
      {
        method,
        headers: {
          origin: "https://pdfly-source.github.io",
          "x-api-key": "test-api-key",
          "content-type": "application/json"
        },
        body: method === "POST" ? JSON.stringify({ upi_id: "merchant@bank", account_type: "business" }) : undefined
      }
    ), env, {});
    assert.equal(res.status, 410);
    assert.equal((await res.json()).code, "legacy_endpoint_retired");
  }
  assert.equal(DB.state.upi_id, "");
});
