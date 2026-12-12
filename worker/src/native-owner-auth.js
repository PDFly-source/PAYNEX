const ACCESS_TTL_SECONDS = 15 * 60;
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

const b64url = (bytes) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const randomToken = (bytes = 32) => {
  const value = new Uint8Array(bytes);
  crypto.getRandomValues(value);
  return b64url(value);
};

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function response(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type,authorization",
      "vary": "Origin"
    }
  });
}

function bearer(request) {
  const value = String(request.headers.get("authorization") || "");
  return /^Bearer [A-Za-z0-9_-]{40,}$/.test(value) ? value.slice(7) : "";
}

async function secretMatches(candidate, configured) {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(configured))
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

async function issueSession(env, request, email, authMethod) {
  const sessionId = crypto.randomUUID();
  const accessToken = randomToken();
  const refreshToken = randomToken();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    "INSERT INTO native_owner_sessions (id,owner_email,auth_method,access_token_hash,access_expires_at,refresh_token_hash,refresh_expires_at,created_at,last_used_at,device_label) VALUES (?,?,?,?,?,?,?,?,?,?)"
  ).bind(
    sessionId, email, authMethod, await sha256Hex(accessToken), now + ACCESS_TTL_SECONDS,
    await sha256Hex(refreshToken), now + REFRESH_TTL_SECONDS, now, now,
    String(request.headers.get("x-paynex-device") || "android").slice(0, 80)
  ).run();
  try {
    await env.DB.prepare(
      "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,NULL,?,?,?, ?,?)"
    ).bind(
      crypto.randomUUID(), email, "native_owner.session.created", "native_owner_session", sessionId,
      JSON.stringify({ auth_method: authMethod, device_label: String(request.headers.get("x-paynex-device") || "android").slice(0, 80) })
    ).run();
  } catch (error) {
    await env.DB.prepare("UPDATE native_owner_sessions SET revoked_at=?,revoke_reason='audit_write_failed' WHERE id=?")
      .bind(now, sessionId).run().catch(() => {});
    throw error;
  }
  return {
    authenticated: true,
    auth_method: authMethod,
    owner_email: email,
    session_id: sessionId,
    access_token: accessToken,
    access_expires_in: ACCESS_TTL_SECONDS,
    refresh_token: refreshToken,
    refresh_expires_in: REFRESH_TTL_SECONDS,
    token_type: "Bearer"
  };
}


function decodeBase64Url(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

async function verifyGoogleIdToken(token, env, expectedNonce) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;
    const audience = String(env.NATIVE_GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID || "").trim();
    const allowedEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
    if (!audience || !allowedEmail) return null;
    const now = Math.floor(Date.now() / 1000);
    if (!["accounts.google.com", "https://accounts.google.com"].includes(claims.iss)) return null;
    const allowedAzp = new Set([audience, String(env.NATIVE_GOOGLE_ANDROID_CLIENT_ID || "").trim()].filter(Boolean));
    if (claims.aud !== audience || (claims.azp && !allowedAzp.has(claims.azp))) return null;
    if (!Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 3600) return null;
    if (!Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat < now - 3600) return null;
    if (typeof claims.sub !== "string" || claims.sub.length < 5 || claims.email_verified !== true) return null;
    if (!expectedNonce || claims.nonce !== expectedNonce) return null;
    const email = String(claims.email || "").trim().toLowerCase();
    if (!email || email !== allowedEmail) return null;
    const keyResponse = await fetch("https://www.googleapis.com/oauth2/v3/certs", { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!keyResponse.ok) return null;
    const keySet = await keyResponse.json();
    const jwk = keySet.keys?.find((key) => key.kid === header.kid && key.kty === "RSA" && key.use === "sig");
    if (!jwk) return null;
    const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const verified = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      publicKey,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1])
    );
    return verified ? { email, subject: claims.sub } : null;
  } catch {
    return null;
  }
}

// Fail closed when migration 0037 has not been applied. Without the table every
// native route would surface a 500 and the app would show a generic error; a 503
// with a named migration is honest and actionable.
const NATIVE_SCHEMA_MISSING = {
  error: "Native Owner sessions are not provisioned. Apply migration 0037_native_owner_sessions.sql first.",
  code: "native_sessions_not_provisioned"
};

function isMissingNativeSessions(error) {
  return /no such table:?\s*native_owner_sessions/i.test(String((error && error.message) || error || ""));
}

let nativeSchemaReady = false;

async function ensureNativeSchema(env) {
  if (nativeSchemaReady) return true;
  try {
    await env.DB.prepare("SELECT 1 FROM native_owner_sessions LIMIT 1").first();
    nativeSchemaReady = true;
    return true;
  } catch (error) {
    if (isMissingNativeSessions(error)) return false;
    // Any other database problem is left to the route so it can report its own status.
    return true;
  }
}

export async function verifyNativeOwnerAccess(request, env) {
  const token = bearer(request);
  if (!token) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT id,owner_email,auth_method FROM native_owner_sessions WHERE access_token_hash=? AND access_expires_at>? AND refresh_expires_at>? AND revoked_at IS NULL LIMIT 1"
    ).bind(await sha256Hex(token), Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000)).first();
    if (!row) return null;
    await env.DB.prepare("UPDATE native_owner_sessions SET last_used_at=? WHERE id=? AND revoked_at IS NULL")
      .bind(Math.floor(Date.now() / 1000), row.id).run();
    return { ok: true, email: row.owner_email, authMethod: row.auth_method, sessionId: row.id };
  } catch {
    return null;
  }
}

export async function handleNativeOwnerAuthRequest(request, env, origin = "*") {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/native/owner/")) return null;
  if (request.method !== "POST" && !(request.method === "GET" && url.pathname === "/api/native/owner/session")) {
    return response({ error: "Method not allowed" }, 405, origin);
  }

  if (!(await ensureNativeSchema(env))) return response(NATIVE_SCHEMA_MISSING, 503, origin);

  if (request.method === "POST" && url.pathname === "/api/native/owner/google-nonce") {
    try {
      const nonce = randomToken();
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare("INSERT INTO native_owner_google_nonces (nonce_hash,expires_at,created_at,consumed_at) VALUES (?,?,?,NULL)")
        .bind(await sha256Hex(nonce), now + 300, now).run();
      return response({ nonce, expires_in: 300 }, 200, origin);
    } catch {
      return response({ error: "Google sign-in challenge service is unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && url.pathname === "/api/native/owner/google-login") {
    const raw = await request.text();
    if (raw.length > 16384) return response({ error: "Invalid request" }, 413, origin);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    const identity = await verifyGoogleIdToken(body?.id_token, env, body?.nonce);
    if (!identity) return response({ error: "Google identity could not be verified or is not authorised" }, 401, origin);
    try {
      const nonceHash = await sha256Hex(String(body?.nonce || ""));
      const now = Math.floor(Date.now() / 1000);
      const consumed = await env.DB.prepare(
        "UPDATE native_owner_google_nonces SET consumed_at=? WHERE nonce_hash=? AND expires_at>? AND consumed_at IS NULL RETURNING nonce_hash"
      ).bind(now, nonceHash, now).first();
      if (!consumed) return response({ error: "Google sign-in challenge expired or already used" }, 401, origin);
      return response(await issueSession(env, request, identity.email, "google"), 200, origin);
    } catch {
      return response({ error: "Native Owner session storage is unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && url.pathname === "/api/native/owner/admin-key-login") {
    const configured = String(env.ADMIN_ACCESS_KEY || "");
    if (!/^[0-9a-f]{64}$/i.test(configured)) return response({ error: "Native Admin Key authentication is not configured" }, 503, origin);
    const raw = await request.text();
    if (raw.length > 4096) return response({ error: "Invalid request" }, 413, origin);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    const candidate = typeof body?.key === "string" ? body.key.trim() : "";
    if (!/^[0-9a-f]{64}$/i.test(candidate) || !(await secretMatches(candidate, configured))) {
      return response({ error: "Invalid Admin Key" }, 401, origin);
    }
    const email = String(env.ADMIN_EMAIL || "").trim().toLowerCase() || "admin-secret-key";
    try {
      return response(await issueSession(env, request, email, "admin_key"), 200, origin);
    } catch {
      return response({ error: "Native Owner session storage is unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && url.pathname === "/api/native/owner/refresh") {
    const raw = await request.text();
    if (raw.length > 4096) return response({ error: "Invalid request" }, 413, origin);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    const refreshToken = typeof body?.refresh_token === "string" ? body.refresh_token : "";
    if (!/^[A-Za-z0-9_-]{40,}$/.test(refreshToken)) return response({ error: "Invalid refresh token" }, 401, origin);
    try {
      const oldHash = await sha256Hex(refreshToken);
      const nextAccess = randomToken();
      const nextRefresh = randomToken();
      const now = Math.floor(Date.now() / 1000);
      const row = await env.DB.prepare(
        "UPDATE native_owner_sessions SET access_token_hash=?,access_expires_at=?,refresh_token_hash=?,refresh_expires_at=?,last_used_at=? WHERE refresh_token_hash=? AND refresh_expires_at>? AND revoked_at IS NULL RETURNING id,owner_email,auth_method"
      ).bind(
        await sha256Hex(nextAccess), now + ACCESS_TTL_SECONDS, await sha256Hex(nextRefresh),
        now + REFRESH_TTL_SECONDS, now, oldHash, now
      ).first();
      if (!row) return response({ error: "Refresh token expired, revoked or already rotated" }, 401, origin);
      return response({
        authenticated: true, auth_method: row.auth_method, owner_email: row.owner_email,
        session_id: row.id, access_token: nextAccess, access_expires_in: ACCESS_TTL_SECONDS,
        refresh_token: nextRefresh, refresh_expires_in: REFRESH_TTL_SECONDS, token_type: "Bearer"
      }, 200, origin);
    } catch {
      return response({ error: "Session refresh is unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && url.pathname === "/api/native/owner/logout") {
    const raw = await request.text();
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
    const token = typeof body?.refresh_token === "string" ? body.refresh_token : "";
    if (!token) return response({ error: "Refresh token required" }, 400, origin);
    try {
      const result = await env.DB.prepare(
        "UPDATE native_owner_sessions SET revoked_at=?,revoke_reason='owner_logout' WHERE refresh_token_hash=? AND revoked_at IS NULL RETURNING id,owner_email"
      ).bind(Math.floor(Date.now() / 1000), await sha256Hex(token)).all();
      for (const row of result.results || []) {
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,NULL,?,'native_owner.session.revoked','native_owner_session',?,?)"
        ).bind(crypto.randomUUID(), row.owner_email, row.id, JSON.stringify({ reason: "owner_logout" })).run();
      }
      return response({ revoked: (result.results || []).length > 0 }, 200, origin);
    } catch {
      return response({ error: "Session revocation is unavailable" }, 503, origin);
    }
  }

  if (request.method === "GET" && url.pathname === "/api/native/owner/session") {
    const session = await verifyNativeOwnerAccess(request, env);
    return session
      ? response({ authenticated: true, owner_email: session.email, auth_method: session.authMethod, session_id: session.sessionId }, 200, origin)
      : response({ authenticated: false }, 401, origin);
  }

  return response({ error: "Native Owner authentication route not found" }, 404, origin);
}
