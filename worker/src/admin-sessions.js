// F3: server-side tracking for admin secret-key sessions.
//
// The cookie stays a signed `expires.nonce.signature` value, so verification is
// still cryptographic. This module adds a revocation list keyed by a hash of the
// nonce: the database never holds a value that can be replayed as a cookie.
//
// Rollout compatibility: if migration 0035 has not been applied, every function
// reports "not available" and the caller keeps the previous stateless behaviour.

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value ?? "")));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function headerValue(request, name) {
  try { return request?.headers?.get(name) || ""; } catch { return ""; }
}

export async function adminSessionsTableExists(env) {
  try {
    const row = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='admin_sessions' LIMIT 1"
    ).first();
    return Boolean(row?.name);
  } catch {
    return false;
  }
}

export async function createAdminSession(env, { nonce, expiresAt, request }) {
  try {
    if (!(await adminSessionsTableExists(env))) return null;
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO admin_sessions (id,nonce_hash,issued_at,expires_at,ip_hash,user_agent_hash,last_seen_at) VALUES (?,?,unixepoch(),?,?,?,unixepoch())"
    ).bind(id, await sha256Hex(nonce), Number(expiresAt), await sha256Hex(headerValue(request, "cf-connecting-ip")), await sha256Hex(headerValue(request, "user-agent"))).run();
    return id;
  } catch {
    return null;
  }
}

export async function getActiveAdminSession(env, nonce) {
  const row = await env.DB.prepare(
    "SELECT id,expires_at,revoked_at FROM admin_sessions WHERE nonce_hash=? LIMIT 1"
  ).bind(await sha256Hex(nonce)).first();
  if (!row) return null;
  if (row.revoked_at) return null;
  if (Number(row.expires_at) <= Math.floor(Date.now() / 1000)) return null;
  return row;
}

export async function touchAdminSession(env, nonce) {
  try {
    await env.DB.prepare(
      "UPDATE admin_sessions SET last_seen_at=unixepoch() WHERE nonce_hash=? AND revoked_at IS NULL"
    ).bind(await sha256Hex(nonce)).run();
  } catch { /* last-seen is cosmetic and must never fail a request */ }
}

export async function revokeAdminSessionByNonce(env, nonce, reason = "logout") {
  try {
    if (!(await adminSessionsTableExists(env))) return null;
    await env.DB.prepare(
      "UPDATE admin_sessions SET revoked_at=unixepoch(), revoked_reason=? WHERE nonce_hash=? AND revoked_at IS NULL"
    ).bind(String(reason).slice(0, 60), await sha256Hex(nonce)).run();
    return true;
  } catch {
    return null;
  }
}

export async function revokeAdminSession(env, id, reason = "admin_revoked") {
  try {
    if (!(await adminSessionsTableExists(env))) return null;
    const result = await env.DB.prepare(
      "UPDATE admin_sessions SET revoked_at=unixepoch(), revoked_reason=? WHERE id=? AND revoked_at IS NULL"
    ).bind(String(reason).slice(0, 60), id).run();
    return Number(result?.meta?.changes ?? 0) > 0;
  } catch {
    return null;
  }
}

export async function revokeAllAdminSessions(env, { exceptNonce = null } = {}) {
  try {
    if (!(await adminSessionsTableExists(env))) return null;
    const result = exceptNonce
      ? await env.DB.prepare(
          "UPDATE admin_sessions SET revoked_at=unixepoch(), revoked_reason='revoked_all' WHERE revoked_at IS NULL AND nonce_hash<>?"
        ).bind(await sha256Hex(exceptNonce)).run()
      : await env.DB.prepare(
          "UPDATE admin_sessions SET revoked_at=unixepoch(), revoked_reason='revoked_all' WHERE revoked_at IS NULL"
        ).run();
    return Number(result?.meta?.changes ?? 0);
  } catch {
    return null;
  }
}

export async function listAdminSessions(env) {
  try {
    if (!(await adminSessionsTableExists(env))) return null;
    const rows = await env.DB.prepare(
      "SELECT id,issued_at,expires_at,revoked_at,revoked_reason,last_seen_at FROM admin_sessions ORDER BY issued_at DESC LIMIT 50"
    ).all();
    return (rows?.results || []).map((row) => ({
      id: row.id,
      issued_at: row.issued_at,
      expires_at: row.expires_at,
      revoked_at: row.revoked_at ?? null,
      revoked_reason: row.revoked_reason ?? null,
      last_seen_at: row.last_seen_at ?? null,
      active: !row.revoked_at && Number(row.expires_at) > Math.floor(Date.now() / 1000),
    }));
  } catch {
    return null;
  }
}
