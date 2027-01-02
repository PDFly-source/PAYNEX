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

export async function sha256Hex(value) {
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
      "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
      "access-control-allow-headers": "content-type,authorization,idempotency-key",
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

/**
 * M1: Fail closed if OWNER_ALLOWLIST_EMAIL / ADMIN_EMAIL is unset or contains multiple addresses.
 * Single exact owner email only; never hardcoded.
 */
export function getOwnerAllowlistEmail(env) {
  const raw = String(env.OWNER_ALLOWLIST_EMAIL || env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (!raw || raw.includes(",") || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return null;
  }
  return raw;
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
  const allowedEmail = getOwnerAllowlistEmail(env);
  if (!allowedEmail) {
    return { ok: false, status: 503, code: "owner_allowlist_not_configured", error: "Owner email allowlist is not configured" };
  }
  const audience = String(env.NATIVE_GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID || "").trim();
  if (!audience) {
    return { ok: false, status: 503, code: "google_auth_not_configured", error: "Google sign-in is not configured on the server" };
  }
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
    return { ok: false, status: 401, code: "invalid_google_token", error: "Google identity token is malformed" };
  }
  try {
    const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0])));
    const claims = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
    if (header.alg !== "RS256" || typeof header.kid !== "string") {
      return { ok: false, status: 401, code: "invalid_google_header", error: "Google token header is invalid" };
    }
    const now = Math.floor(Date.now() / 1000);
    if (!["accounts.google.com", "https://accounts.google.com"].includes(claims.iss)) {
      return { ok: false, status: 401, code: "invalid_issuer", error: "Google token issuer mismatch" };
    }
    const allowedAzp = new Set([audience, ...String(env.NATIVE_GOOGLE_ANDROID_CLIENT_ID || "").split(",").map((v) => v.trim())].filter(Boolean));
    // Android Credential Manager tokens: aud = web client, azp = Android client.
    // Accept azp from the same Google Cloud project as the audience (same
    // project-number prefix) so every registered Android client works without
    // a fragile single-ID secret; explicit list above also honoured.
    const projectOf = (id) => /^([0-9]+)-[a-z0-9]+\.apps\.googleusercontent\.com$/.exec(String(id || ""))?.[1] || "";
    const azpOk = !claims.azp || allowedAzp.has(claims.azp) || (projectOf(claims.azp) && projectOf(claims.azp) === projectOf(audience));
    if (claims.aud !== audience) {
      return { ok: false, status: 401, code: "aud_mismatch", error: "Google token audience mismatch" };
    }
    if (!azpOk) {
      return { ok: false, status: 401, code: "azp_mismatch", error: "Google token authorized-party mismatch" };
    }
    if (!Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 3900) {
      return { ok: false, status: 401, code: "token_expired", error: "Google token expired" };
    }
    if (!Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat < now - 3600) {
      return { ok: false, status: 401, code: "invalid_iat", error: "Google token issue time invalid" };
    }
    if (typeof claims.sub !== "string" || claims.sub.length < 5 || claims.email_verified !== true) {
      return { ok: false, status: 401, code: "email_not_verified", error: "Google email must be verified" };
    }
    if (!expectedNonce || claims.nonce !== expectedNonce) {
      return { ok: false, status: 401, code: "nonce_mismatch", error: "Google sign-in challenge nonce mismatch" };
    }
    const keyResponse = await fetch("https://www.googleapis.com/oauth2/v3/certs", { cf: { cacheTtl: 300, cacheEverything: true } });
    if (!keyResponse.ok) {
      return { ok: false, status: 503, code: "jwks_unavailable", error: "Google JWKS keys are unavailable" };
    }
    const keySet = await keyResponse.json();
    const jwk = keySet.keys?.find((key) => key.kid === header.kid && key.kty === "RSA" && key.use === "sig");
    if (!jwk) {
      return { ok: false, status: 401, code: "unknown_signing_key", error: "Google signing key not found" };
    }
    const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const verified = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      publicKey,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(parts[0] + "." + parts[1])
    );
    if (!verified) {
      return { ok: false, status: 401, code: "invalid_signature", error: "Google token signature verification failed" };
    }
    const email = String(claims.email || "").trim().toLowerCase();
    if (!email || email !== allowedEmail) {
      return { ok: false, status: 403, code: "not_owner", error: "This Google account is not on the owner allowlist" };
    }
    return { ok: true, email, subject: claims.sub };
  } catch {
    return { ok: false, status: 401, code: "google_verification_failed", error: "Google identity could not be verified" };
  }
}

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
    return true;
  }
}

export async function verifyNativeOwnerAccess(request, env) {
  const token = bearer(request);
  if (!token) return null;
  try {
    const now = Math.floor(Date.now() / 1000);
    const row = await env.DB.prepare(
      "SELECT id,owner_email,auth_method FROM native_owner_sessions WHERE access_token_hash=? AND access_expires_at>? AND refresh_expires_at>? AND revoked_at IS NULL LIMIT 1"
    ).bind(await sha256Hex(token), now, now).first();
    if (!row) return null;
    await env.DB.prepare("UPDATE native_owner_sessions SET last_used_at=? WHERE id=? AND revoked_at IS NULL")
      .bind(now, row.id).run();
    return { ok: true, email: row.owner_email, authMethod: row.auth_method, sessionId: row.id, principal: "owner_session" };
  } catch {
    return null;
  }
}

export async function handleNativeOwnerAuthRequest(request, env, origin = "*") {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/native/owner/")) return null;
  const p = url.pathname;
  const isGetMe = request.method === "GET" && (p === "/api/native/owner/session" || p === "/api/native/owner/me");
  if (request.method !== "POST" && !isGetMe) {
    return response({ error: "Method not allowed", code: "method_not_allowed" }, 405, origin);
  }

  if (!(await ensureNativeSchema(env))) return response(NATIVE_SCHEMA_MISSING, 503, origin);

  if (request.method === "POST" && (p === "/api/native/owner/google-nonce" || p === "/api/native/owner/nonce")) {
    try {
      const nonce = randomToken();
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare("INSERT INTO native_owner_google_nonces (nonce_hash,expires_at,created_at,consumed_at) VALUES (?,?,?,NULL)")
        .bind(await sha256Hex(nonce), now + 600, now).run();
      return response({ nonce, expires_in: 600 }, 200, origin);
    } catch {
      return response({ error: "Google sign-in challenge service is unavailable", code: "nonce_service_unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && (p === "/api/native/owner/google-login" || p === "/api/native/owner/google")) {
    const raw = await request.text();
    if (raw.length > 16384) return response({ error: "Invalid request", code: "payload_too_large" }, 413, origin);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    const result = await verifyGoogleIdToken(body?.id_token, env, body?.nonce);
    if (!result.ok) {
      return response({ error: result.error, code: result.code }, result.status, origin);
    }
    try {
      const nonceHash = await sha256Hex(String(body?.nonce || ""));
      const now = Math.floor(Date.now() / 1000);
      const consumed = await env.DB.prepare(
        "UPDATE native_owner_google_nonces SET consumed_at=? WHERE nonce_hash=? AND expires_at>? AND consumed_at IS NULL RETURNING nonce_hash"
      ).bind(now, nonceHash, now).first();
      if (!consumed) {
        return response({ error: "Google sign-in challenge expired or already used", code: "nonce_consumed_or_expired" }, 401, origin);
      }
      return response(await issueSession(env, request, result.email, "google"), 200, origin);
    } catch {
      return response({ error: "Native Owner session storage is unavailable", code: "session_storage_unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && (p === "/api/native/owner/admin-key-login" || p === "/api/native/owner/admin-key")) {
    const allowedEmail = getOwnerAllowlistEmail(env);
    if (!allowedEmail) {
      return response({ error: "Owner email allowlist is not configured", code: "owner_allowlist_not_configured" }, 503, origin);
    }
    const configured = String(env.ADMIN_ACCESS_KEY || "");
    if (!/^[0-9a-f]{64}$/i.test(configured)) {
      return response({ error: "Native Admin Key authentication is not configured", code: "admin_key_not_configured" }, 503, origin);
    }
    const raw = await request.text();
    if (raw.length > 4096) return response({ error: "Invalid request", code: "payload_too_large" }, 413, origin);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    const candidate = typeof body?.key === "string" ? body.key.trim() : "";
    if (!/^[0-9a-f]{64}$/i.test(candidate) || !(await secretMatches(candidate, configured))) {
      return response({ error: "Invalid Admin Key", code: "invalid_admin_key" }, 401, origin);
    }
    try {
      return response(await issueSession(env, request, allowedEmail, "admin_key"), 200, origin);
    } catch {
      return response({ error: "Native Owner session storage is unavailable", code: "session_storage_unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && p === "/api/native/owner/refresh") {
    const raw = await request.text();
    if (raw.length > 4096) return response({ error: "Invalid request", code: "payload_too_large" }, 413, origin);
    let body;
    try { body = JSON.parse(raw); } catch { body = null; }
    const refreshToken = typeof body?.refresh_token === "string" ? body.refresh_token : "";
    if (!/^[A-Za-z0-9_-]{40,}$/.test(refreshToken)) {
      return response({ error: "Invalid refresh token", code: "invalid_refresh_token" }, 401, origin);
    }
    try {
      const oldHash = await sha256Hex(refreshToken);
      const now = Math.floor(Date.now() / 1000);

      const reused = await env.DB.prepare(
        "SELECT session_id, rotated_at FROM native_owner_refresh_history WHERE token_hash=? LIMIT 1"
      ).bind(oldHash).first().catch(() => null);
      if (reused) {
        // Concurrent-refresh grace (2027-01-02 auto-confirm failure):
        // the UI, the notification listener and the periodic worker can
        // all refresh with the same stored token at once (app open
        // while a credit flushes). The winner rotates; the losers then
        // present the just-rotated token. Revoking the whole session
        // for that race killed every token and queued evidence could
        // never sync. Within 5 minutes of rotation this is treated as
        // that race: 401 WITHOUT revoking, and the client re-reads the
        // stored (winner-saved) refresh token and retries. Reuse after
        // the grace window is still treated as theft and revokes.
        const rotatedAt = Number(reused.rotated_at || 0);
        if (rotatedAt > 0 && now - rotatedAt <= 300) {
          return response({
            error: "Refresh token was just rotated by a concurrent refresh; re-read the stored token and retry",
            code: "refresh_token_rotated_recently"
          }, 401, origin);
        }
        await env.DB.prepare(
          "UPDATE native_owner_sessions SET revoked_at=?, revoke_reason='refresh_token_reuse' WHERE id=? AND revoked_at IS NULL"
        ).bind(now, reused.session_id).run().catch(() => {});
        return response({ error: "Refresh token reuse detected; session revoked", code: "refresh_token_reused" }, 401, origin);
      }

      const nextAccess = randomToken();
      const nextRefresh = randomToken();
      const row = await env.DB.prepare(
        "UPDATE native_owner_sessions SET access_token_hash=?,access_expires_at=?,refresh_token_hash=?,refresh_expires_at=?,last_used_at=? WHERE refresh_token_hash=? AND refresh_expires_at>? AND revoked_at IS NULL RETURNING id,owner_email,auth_method"
      ).bind(
        await sha256Hex(nextAccess), now + ACCESS_TTL_SECONDS, await sha256Hex(nextRefresh),
        now + REFRESH_TTL_SECONDS, now, oldHash, now
      ).first();
      if (!row) {
        return response({ error: "Refresh token expired, revoked or already rotated", code: "refresh_token_invalid" }, 401, origin);
      }
      await env.DB.prepare(
        "INSERT OR IGNORE INTO native_owner_refresh_history (token_hash,session_id,rotated_at) VALUES (?,?,?)"
      ).bind(oldHash, row.id, now).run().catch(() => {});
      return response({
        authenticated: true, auth_method: row.auth_method, owner_email: row.owner_email,
        session_id: row.id, access_token: nextAccess, access_expires_in: ACCESS_TTL_SECONDS,
        refresh_token: nextRefresh, refresh_expires_in: REFRESH_TTL_SECONDS, token_type: "Bearer"
      }, 200, origin);
    } catch {
      return response({ error: "Session refresh is unavailable", code: "refresh_unavailable" }, 503, origin);
    }
  }

  if (request.method === "POST" && p === "/api/native/owner/logout") {
    const raw = await request.text();
    let body;
    try { body = JSON.parse(raw || "{}"); } catch { body = {}; }
    const refreshToken = typeof body?.refresh_token === "string" ? body.refresh_token : "";
    const accessToken = bearer(request);
    if (!refreshToken && !accessToken) {
      return response({ error: "Refresh token or Bearer access token required", code: "token_required" }, 400, origin);
    }
    try {
      const now = Math.floor(Date.now() / 1000);
      let rows = [];
      if (refreshToken) {
        const res = await env.DB.prepare(
          "UPDATE native_owner_sessions SET revoked_at=?,revoke_reason='owner_logout' WHERE refresh_token_hash=? AND revoked_at IS NULL RETURNING id,owner_email"
        ).bind(now, await sha256Hex(refreshToken)).all();
        rows = res.results || [];
      }
      // M5: If refresh_token was stale/absent, still revoke using valid Bearer access token.
      if (rows.length === 0 && accessToken) {
        const res = await env.DB.prepare(
          "UPDATE native_owner_sessions SET revoked_at=?,revoke_reason='owner_logout' WHERE access_token_hash=? AND revoked_at IS NULL RETURNING id,owner_email"
        ).bind(now, await sha256Hex(accessToken)).all();
        rows = res.results || [];
      }
      for (const row of rows) {
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,NULL,?,'native_owner.session.revoked','native_owner_session',?,?)"
        ).bind(crypto.randomUUID(), row.owner_email, row.id, JSON.stringify({ reason: "owner_logout" })).run();
      }
      return response({ revoked: rows.length > 0 }, 200, origin);
    } catch {
      return response({ error: "Session revocation is unavailable", code: "logout_unavailable" }, 503, origin);
    }
  }

  if (isGetMe) {
    const session = await verifyNativeOwnerAccess(request, env);
    return session
      ? response({ authenticated: true, owner_email: session.email, auth_method: session.authMethod, session_id: session.sessionId, principal: "owner_session" }, 200, origin)
      : response({ authenticated: false, code: "unauthenticated" }, 401, origin);
  }

  return response({ error: "Native Owner authentication route not found", code: "not_found" }, 404, origin);
}
