const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PACKAGE_RE = /^[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+){1,5}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export function validateLocalProofObservation(input) {
  if (!input || typeof input !== "object") throw new Error("Invalid observation");
  const eventUuid = String(input.eventUuid || "");
  const amountMinor = input.amountMinor == null ? null : Number(input.amountMinor);
  const direction = String(input.direction || "unknown");
  const packageName = String(input.packageName || "");
  const observedAt = String(input.observedAt || "");
  const parserVersion = String(input.parserVersion || "");
  if (!UUID_RE.test(eventUuid)) throw new Error("Invalid event UUID");
  if (amountMinor !== null && (!Number.isSafeInteger(amountMinor) || amountMinor <= 0)) throw new Error("Invalid amount");
  if (!["credit", "debit", "unknown"].includes(direction)) throw new Error("Invalid direction");
  if (!PACKAGE_RE.test(packageName)) throw new Error("Invalid package name");
  const timestamp = Date.parse(observedAt);
  if (!Number.isFinite(timestamp)) throw new Error("Invalid observation timestamp");
  if (Math.abs(Date.now() - timestamp) > 5 * 60 * 1000) throw new Error("Observation timestamp outside allowed window");
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(parserVersion)) throw new Error("Invalid parser version");
  return { eventUuid, amountMinor, direction, packageName, observedAt: new Date(timestamp).toISOString(), parserVersion };
}

export function canonicalLocalProofMessage({ nonce, deviceId, observation, payloadHash }) {
  return [
    nonce,
    deviceId,
    observation.eventUuid,
    observation.amountMinor ?? "",
    observation.observedAt,
    observation.packageName,
    observation.parserVersion,
    payloadHash
  ].join(".");
}

export async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(x => x.toString(16).padStart(2, "0")).join("");
}

export async function verifyLocalProofSignature({ publicKeyJwk, signature, message }) {
  if (!publicKeyJwk || publicKeyJwk.kty !== "EC" || publicKeyJwk.crv !== "P-256" ||
      typeof publicKeyJwk.x !== "string" || typeof publicKeyJwk.y !== "string" ||
      publicKeyJwk.d !== undefined) throw new Error("Invalid device public key");
  if (typeof signature !== "string" || !B64URL_RE.test(signature)) throw new Error("Invalid signature encoding");
  const raw = Uint8Array.from(atob(signature.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - signature.length % 4) % 4)), c => c.charCodeAt(0));
  if (raw.length !== 64) throw new Error("Invalid P-256 signature length");
  const key = await crypto.subtle.importKey("jwk", publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw, new TextEncoder().encode(message));
  if (!valid) throw new Error("Invalid device signature");
  return true;
}

export { UUID_RE };
