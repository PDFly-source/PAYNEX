/**
 * Paytm PG v1 initiate + v3 order-status adapter for Cloudflare Workers.
 * Uses WebCrypto AES-128-CBC/SHA-256 to match Paytm's official Node checksum
 * implementation; no provider secret is exposed to the browser.
 */
const IV = new TextEncoder().encode("@@@@&&&&####$$$$");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
function hex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(value) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
async function aesKey(merchantKey) {
  const raw = encoder.encode(String(merchantKey || ""));
  if (raw.length !== 16) throw new Error("Paytm merchant key must be exactly 16 bytes");
  return crypto.subtle.importKey("raw", raw, { name: "AES-CBC" }, false, ["encrypt", "decrypt"]);
}
export async function generatePaytmSignature(data, merchantKey, salt) {
  if (typeof data !== "string") throw new TypeError("Paytm checksum input must be the exact JSON string");
  const randomSalt = salt || toBase64(crypto.getRandomValues(new Uint8Array(3)));
  if (!/^[A-Za-z0-9+/]{4}$/.test(randomSalt)) throw new Error("Paytm checksum salt must be four base64 characters");
  const hash = await sha256Hex(data + "|" + randomSalt);
  const key = await aesKey(merchantKey);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-CBC", iv: IV }, key, encoder.encode(hash + randomSalt));
  return toBase64(new Uint8Array(encrypted));
}
export async function verifyPaytmSignature(data, merchantKey, signature) {
  if (typeof data !== "string" || typeof signature !== "string" || !signature) return false;
  try {
    const key = await aesKey(merchantKey);
    const decrypted = await crypto.subtle.decrypt({ name: "AES-CBC", iv: IV }, key, fromBase64(signature));
    const value = decoder.decode(decrypted);
    if (!/^[a-f0-9]{64}[A-Za-z0-9+/]{4}$/.test(value)) return false;
    const salt = value.slice(-4);
    const expected = await sha256Hex(data + "|" + salt) + salt;
    if (expected.length !== value.length) return false;
    let diff = 0;
    for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ value.charCodeAt(i);
    return diff === 0;
  } catch {
    return false;
  }
}
export function paytmBaseUrl(environment) {
  if (environment === "production") return "https://secure.paytmpayments.com";
  if (environment === "staging") return "https://securestage.paytmpayments.com";
  throw new Error("PAYTM_ENVIRONMENT must be staging or production");
}
async function postSigned(path, body, config, query = "") {
  const { mid, merchantKey, environment, fetchImpl = fetch } = config;
  if (!mid || !merchantKey) throw new Error("Paytm MID and merchant key are required");
  const bodyJson = JSON.stringify(body);
  const signature = await generatePaytmSignature(bodyJson, merchantKey);
  const url = paytmBaseUrl(environment) + path + query;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ body, head: { signature } }),
    signal: AbortSignal.timeout(15000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.body || !payload?.head?.signature) {
    throw new Error("Paytm API request failed with HTTP " + response.status);
  }
  const responseBodyJson = JSON.stringify(payload.body);
  if (!await verifyPaytmSignature(responseBodyJson, merchantKey, payload.head.signature)) {
    throw new Error("Paytm response checksum verification failed");
  }
  return payload.body;
}
export async function initiatePaytmPayment({ mid, merchantKey, environment, websiteName, orderId, amountMinor, customerId, customerEmail, callbackUrl, fetchImpl }) {
  if (!/^[A-Za-z0-9@._-]{1,50}$/.test(orderId)) throw new Error("Invalid Paytm order ID");
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) throw new Error("Invalid payment amount");
  if (!callbackUrl || !/^https:\/\//i.test(callbackUrl)) throw new Error("HTTPS Paytm callback URL is required");
  const resolvedWebsiteName = String(websiteName || (environment === "staging" ? "WEBSTAGING" : "")).trim();
  if (!resolvedWebsiteName) throw new Error("PAYTM_WEBSITE_NAME must match the value configured in the Paytm merchant dashboard");
  const body = {
    requestType: "Payment",
    mid,
    websiteName: resolvedWebsiteName,
    orderId,
    callbackUrl,
    txnAmount: { value: (amountMinor / 100).toFixed(2), currency: "INR" },
    userInfo: {
      custId: String(customerId || "PAYNEX_CUSTOMER").replace(/[^A-Za-z0-9@!_$.=]/g, "_").slice(0, 64),
      ...(customerEmail ? { email: customerEmail } : {})
    }
  };
  const response = await postSigned("/theia/api/v1/initiateTransaction", body, {
    mid, merchantKey, environment, fetchImpl
  }, "?mid=" + encodeURIComponent(mid) + "&orderId=" + encodeURIComponent(orderId));
  if (response.resultInfo?.resultStatus !== "S" || typeof response.txnToken !== "string" || !response.txnToken) {
    throw new Error("Paytm did not return a valid transaction token: " + String(response.resultInfo?.resultMsg || "unknown response"));
  }
  return { orderId, txnToken: response.txnToken, amount: body.txnAmount.value };
}
export async function fetchPaytmPaymentStatus({ mid, merchantKey, environment, orderId, expectedAmountMinor, fetchImpl }) {
  const body = { mid, orderId };
  const response = await postSigned("/v3/order/status", body, { mid, merchantKey, environment, fetchImpl });
  if (response.orderId !== orderId || response.mid !== mid) throw new Error("Paytm order or MID mismatch");
  const resultStatus = String(response.resultInfo?.resultStatus || "").toUpperCase();
  if (resultStatus === "NO_RECORD_FOUND") {
    return { status: "pending", orderId, amountMinor: expectedAmountMinor, currency: "INR", evidence: response };
  }
  const amount = Number(response.txnAmount);
  if (response.txnAmount != null && (!Number.isFinite(amount) || Math.round(amount * 100) !== expectedAmountMinor)) {
    throw new Error("Paytm status amount mismatch");
  }
  if (resultStatus === "TXN_SUCCESS") {
    if (!response.txnId || response.txnAmount == null) throw new Error("Paytm success response is missing transaction ID or amount");
    return { status: "succeeded", orderId, providerTransactionId: String(response.txnId), amountMinor: expectedAmountMinor, currency: "INR", evidence: response };
  }
  if (resultStatus === "TXN_FAILURE") {
    if (response.txnAmount == null) throw new Error("Paytm failure response is missing amount");
    return { status: "failed", orderId, amountMinor: expectedAmountMinor, currency: "INR", evidence: response };
  }
  return { status: "pending", orderId, amountMinor: expectedAmountMinor, currency: "INR", evidence: response };
}
export async function verifyPaytmCallbackFields(fields, merchantKey) {
  const signature = String(fields?.CHECKSUMHASH || "");
  if (!signature) return false;
  const canonical = Object.keys(fields).filter((key) => key !== "CHECKSUMHASH").sort()
    .map((key) => String(fields[key] ?? "")).join("|");
  return verifyPaytmSignature(canonical, merchantKey, signature);
}
