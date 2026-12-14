// Premium workspace modules (owner console, admin-authenticated).
//
// Scope rules enforced here:
//   * Every route requires the existing admin authentication (secret-key session or
//     verified allowlisted Google/email session). No merchant or public access.
//   * Every write appends an audit_logs row with actor, action and a small metadata
//     payload. No secrets, tokens or document bodies are written to the audit trail.
//   * This module never touches payment state. It does not confirm payments, does not
//     write to transactions/orders/payment_attempts/ledger_*, and never sets
//     bank_verified. Loyalty points are bookkeeping only, not money.
//   * UPI mandates are provider-gated: creation is refused unless a mandate adapter is
//     explicitly configured in the environment.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LIMIT = 100;

export const PREMIUM_PREFIX = "/api/admin/premium";
export const PREMIUM_AUDIT_PREFIX = "premium.";

const makeId = () => crypto.randomUUID();
const txt = (value, max) => String(value === undefined || value === null ? "" : value).trim().slice(0, max);
const intOrNull = (value) => {
  if (value === undefined || value === null || value === "") return null;
  // Money minor-units, limits and counters must be exact integers. Never silently
  // truncate a fractional request or accept values beyond JS's safe integer range.
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
};
const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

function rows(result) {
  return (result && result.results) || [];
}

async function audit(env, { merchantId, actor, action, resourceType, resourceId, metadata }) {
  await env.DB.prepare(
    "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,?,?,?,?)"
  ).bind(makeId(), merchantId || null, actor || "admin", action, resourceType || null, resourceId || null, JSON.stringify(metadata || {})).run();
}

async function merchantExists(env, merchantId) {
  if (!UUID_RE.test(String(merchantId || ""))) return null;
  return await env.DB.prepare("SELECT id,business_name,status FROM merchants WHERE id=?").bind(merchantId).first();
}

export async function handlePremiumModulesRequest(request, env, origin, authenticateAdmin, json) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(PREMIUM_PREFIX)) return null;

  const auth = await authenticateAdmin(request, env);
  if (!auth || !auth.ok) {
    return json({ error: (auth && auth.error) || "Admin authentication required" }, (auth && auth.status) || 401, origin);
  }
  const actor = auth.email || "admin";
  const method = request.method;
  const parts = url.pathname.slice(PREMIUM_PREFIX.length).split("/").filter(Boolean);
  const [resource, key, verb] = parts;
  const q = url.searchParams;
  const limit = Math.min(Math.max(intOrNull(q.get("limit")) || 50, 1), MAX_LIMIT);
  const offset = Math.max(intOrNull(q.get("offset")) || 0, 0);
  const body = method === "GET" || method === "DELETE" ? {} : await request.json().catch(() => ({}));
  const bad = (message, status = 400) => json({ error: message }, status, origin);

  // ---------------------------------------------------------------- summary
  if (resource === "summary" && method === "GET") {
    const one = async (sql) => {
      const row = await env.DB.prepare(sql).first();
      return Number((row && (row.n || row.c)) || 0);
    };
    return json({
      customers: await one("SELECT COUNT(*) AS n FROM merchant_customers"),
      products: await one("SELECT COUNT(*) AS n FROM offer_catalog"),
      discounts: await one("SELECT COUNT(*) AS n FROM merchant_discounts WHERE status='active'"),
      open_tickets: await one("SELECT COUNT(*) AS n FROM support_tickets WHERE status IN ('open','pending')"),
      open_disputes: await one("SELECT COUNT(*) AS n FROM payment_disputes WHERE status IN ('open','evidence_required')"),
      webhook_endpoints: await one("SELECT COUNT(*) AS n FROM webhook_endpoints"),
      devices: await one("SELECT COUNT(*) AS n FROM localproof_devices"),
      integrations: await one("SELECT COUNT(*) AS n FROM merchant_integrations WHERE status='active'"),
      mandates: await one("SELECT COUNT(*) AS n FROM upi_mandates"),
      loyalty_accounts: await one("SELECT COUNT(*) AS n FROM loyalty_accounts"),
      paynex_holds_funds: false,
      bank_verified_supported: false
    }, 200, origin);
  }

  // ---------------------------------------------------------------- customers
  if (resource === "customers") {
    if (method === "GET") {
      const merchantId = txt(q.get("merchant_id"), 64);
      const term = txt(q.get("q"), 80);
      const params = [];
      let sql = "SELECT id,merchant_id,customer_ref,display_name,email,phone,status,created_at,updated_at FROM merchant_customers WHERE 1=1";
      if (merchantId) { sql += " AND merchant_id=?"; params.push(merchantId); }
      if (term) { sql += " AND (customer_ref LIKE ? OR display_name LIKE ? OR email LIKE ?)"; params.push(`%${term}%`, `%${term}%`, `%${term}%`); }
      sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
      params.push(limit, offset);
      return json({ customers: rows(await env.DB.prepare(sql).bind(...params).all()), limit, offset }, 200, origin);
    }
    if (method === "POST") {
      const merchantId = txt(body.merchant_id, 64);
      const merchant = await merchantExists(env, merchantId);
      if (!merchant) return bad("A valid merchant_id is required");
      const customerRef = txt(body.customer_ref, 80);
      if (customerRef.length < 2) return bad("customer_ref must be at least 2 characters");
      const email = txt(body.email, 254);
      if (email && !EMAIL_RE.test(email)) return bad("A valid email is required");
      const displayName = txt(body.display_name, 120) || null;
      const phone = txt(body.phone, 32) || null;
      const notes = txt(body.notes, 500) || null;
      const existing = await env.DB.prepare("SELECT id FROM merchant_customers WHERE merchant_id=? AND customer_ref=?").bind(merchantId, customerRef).first();
      if (existing) return json({ error: "A customer with this reference already exists for the merchant" }, 409, origin);
      const customerId = makeId();
      await env.DB.prepare(
        "INSERT INTO merchant_customers (id,merchant_id,customer_ref,display_name,email,phone,notes) VALUES (?,?,?,?,?,?,?)"
      ).bind(customerId, merchantId, customerRef, displayName, email || null, phone, notes).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "customer.created", resourceType: "merchant_customer", resourceId: customerId, metadata: { customer_ref: customerRef, has_email: Boolean(email), has_phone: Boolean(phone) } });
      return json({ id: customerId, merchant_id: merchantId, customer_ref: customerRef }, 201, origin);
    }
    if (method === "PATCH" && key) {
      const row = await env.DB.prepare("SELECT id,merchant_id FROM merchant_customers WHERE id=?").bind(key).first();
      if (!row) return bad("Customer not found", 404);
      const status = body.status === undefined ? null : oneOf(txt(body.status, 20), ["active", "blocked", "archived"], null);
      if (body.status !== undefined && !status) return bad("status must be active, blocked or archived");
      await env.DB.prepare(
        "UPDATE merchant_customers SET display_name=COALESCE(?,display_name), phone=COALESCE(?,phone), notes=COALESCE(?,notes), status=COALESCE(?,status), updated_at=datetime('now') WHERE id=?"
      ).bind(txt(body.display_name, 120) || null, txt(body.phone, 32) || null, txt(body.notes, 500) || null, status, key).run();
      await audit(env, { merchantId: row.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "customer.updated", resourceType: "merchant_customer", resourceId: key, metadata: { status } });
      return json({ id: key, updated: true }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- products (offer_catalog)
  if (resource === "products") {
    if (method === "GET") {
      const merchantId = txt(q.get("merchant_id"), 64);
      const params = [];
      let sql = "SELECT id,merchant_id,kind,title,amount_minor,currency,duration_days,status,created_at FROM offer_catalog WHERE 1=1";
      if (merchantId) { sql += " AND merchant_id=?"; params.push(merchantId); }
      sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
      params.push(limit, offset);
      return json({ products: rows(await env.DB.prepare(sql).bind(...params).all()) }, 200, origin);
    }
    if (method === "POST") {
      const merchantId = txt(body.merchant_id, 64);
      if (!(await merchantExists(env, merchantId))) return bad("A valid merchant_id is required");
      const kind = oneOf(txt(body.kind, 24), ["subscription", "product", "digital_product", "booking", "wallet_topup", "membership", "donation", "invoice", "custom"], null);
      if (!kind) return bad("Unsupported product kind");
      const title = txt(body.title, 120);
      if (title.length < 2) return bad("title must be at least 2 characters");
      const amountMinor = intOrNull(body.amount_minor);
      if (!amountMinor || amountMinor <= 0) return bad("amount_minor must be a positive integer");
      const needsDuration = kind === "subscription" || kind === "membership";
      const durationDays = needsDuration ? intOrNull(body.duration_days) : null;
      if (needsDuration && (!durationDays || durationDays < 1 || durationDays > 3660)) return bad("duration_days is required for subscriptions and memberships");
      const productId = makeId();
      await env.DB.prepare(
        "INSERT INTO offer_catalog (id,merchant_id,kind,title,amount_minor,duration_days,status) VALUES (?,?,?,?,?,?,'active')"
      ).bind(productId, merchantId, kind, title, amountMinor, durationDays).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "product.created", resourceType: "offer", resourceId: productId, metadata: { kind, amount_minor: amountMinor } });
      return json({ id: productId, kind, title, amount_minor: amountMinor }, 201, origin);
    }
    if (method === "PATCH" && key) {
      const row = await env.DB.prepare("SELECT id,merchant_id FROM offer_catalog WHERE id=?").bind(key).first();
      if (!row) return bad("Product not found", 404);
      const status = oneOf(txt(body.status, 20), ["active", "disabled"], null);
      if (!status) return bad("status must be active or disabled");
      await env.DB.prepare("UPDATE offer_catalog SET status=? WHERE id=?").bind(status, key).run();
      await audit(env, { merchantId: row.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "product.status_changed", resourceType: "offer", resourceId: key, metadata: { status } });
      return json({ id: key, status }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- discounts
  if (resource === "discounts") {
    if (method === "GET") {
      const merchantId = txt(q.get("merchant_id"), 64);
      const params = [];
      let sql = "SELECT id,merchant_id,code,kind,value,min_amount_minor,max_redemptions,redemptions,expires_at,status,created_at FROM merchant_discounts WHERE 1=1";
      if (merchantId) { sql += " AND merchant_id=?"; params.push(merchantId); }
      sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
      params.push(limit, offset);
      return json({ discounts: rows(await env.DB.prepare(sql).bind(...params).all()) }, 200, origin);
    }
    if (method === "POST") {
      const merchantId = txt(body.merchant_id, 64);
      if (!(await merchantExists(env, merchantId))) return bad("A valid merchant_id is required");
      const code = txt(body.code, 40).toUpperCase();
      if (!/^[A-Z0-9_-]{3,40}$/.test(code)) return bad("code must be 3-40 characters of A-Z, 0-9, _ or -");
      const kind = oneOf(txt(body.kind, 12), ["percent", "fixed"], null);
      if (!kind) return bad("kind must be percent or fixed");
      const value = intOrNull(body.value);
      if (!value || value <= 0) return bad("value must be a positive integer");
      if (kind === "percent" && value > 100) return bad("percent discounts cannot exceed 100");
      const minAmountInput = body.min_amount_minor;
      const maxRedemptionsInput = body.max_redemptions;
      const minAmount = minAmountInput === undefined || minAmountInput === null || minAmountInput === "" ? 0 : intOrNull(minAmountInput);
      const maxRedemptions = maxRedemptionsInput === undefined || maxRedemptionsInput === null || maxRedemptionsInput === "" ? 0 : intOrNull(maxRedemptionsInput);
      if (minAmount === null || minAmount < 0) return bad("min_amount_minor must be a non-negative safe integer");
      if (maxRedemptions === null || maxRedemptions < 0) return bad("max_redemptions must be a non-negative safe integer");
      const expiresAt = txt(body.expires_at, 40) || null;
      const existing = await env.DB.prepare("SELECT id FROM merchant_discounts WHERE merchant_id=? AND code=?").bind(merchantId, code).first();
      if (existing) return json({ error: "A discount with this code already exists" }, 409, origin);
      const discountId = makeId();
      await env.DB.prepare(
        "INSERT INTO merchant_discounts (id,merchant_id,code,kind,value,min_amount_minor,max_redemptions,expires_at) VALUES (?,?,?,?,?,?,?,?)"
      ).bind(discountId, merchantId, code, kind, value, minAmount, maxRedemptions, expiresAt).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "discount.created", resourceType: "merchant_discount", resourceId: discountId, metadata: { code, kind, value } });
      return json({ id: discountId, code, kind, value }, 201, origin);
    }
    if (method === "PATCH" && key) {
      const row = await env.DB.prepare("SELECT id,merchant_id FROM merchant_discounts WHERE id=?").bind(key).first();
      if (!row) return bad("Discount not found", 404);
      const status = oneOf(txt(body.status, 20), ["active", "disabled"], null);
      if (!status) return bad("status must be active or disabled");
      await env.DB.prepare("UPDATE merchant_discounts SET status=?, updated_at=datetime('now') WHERE id=?").bind(status, key).run();
      await audit(env, { merchantId: row.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "discount.status_changed", resourceType: "merchant_discount", resourceId: key, metadata: { status } });
      return json({ id: key, status }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- support inbox
  if (resource === "support") {
    if (method === "GET" && key === "tickets" && !verb) {
      const merchantId = txt(q.get("merchant_id"), 64);
      const status = txt(q.get("status"), 20);
      const params = [];
      let sql = "SELECT t.id,t.merchant_id,t.subject,t.requester_ref,t.channel,t.priority,t.status,t.created_at,t.updated_at,(SELECT COUNT(*) FROM support_messages m WHERE m.ticket_id=t.id) AS message_count FROM support_tickets t WHERE 1=1";
      if (merchantId) { sql += " AND t.merchant_id=?"; params.push(merchantId); }
      if (status) { sql += " AND t.status=?"; params.push(status); }
      sql += " ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.created_at DESC LIMIT ? OFFSET ?";
      params.push(limit, offset);
      return json({ tickets: rows(await env.DB.prepare(sql).bind(...params).all()) }, 200, origin);
    }
    if (method === "POST" && key === "tickets" && !verb) {
      const merchantId = txt(body.merchant_id, 64);
      if (!(await merchantExists(env, merchantId))) return bad("A valid merchant_id is required");
      const subject = txt(body.subject, 160);
      if (subject.length < 3) return bad("subject must be at least 3 characters");
      const message = txt(body.message !== undefined ? body.message : body.body, 4000);
      if (message.length < 1) return bad("An opening message is required");
      const priority = oneOf(txt(body.priority, 12), ["low", "normal", "high", "urgent"], "normal");
      const channel = oneOf(txt(body.channel, 20), ["workspace", "email", "whatsapp", "phone", "merchant_portal"], "workspace");
      const ticketId = makeId();
      await env.DB.prepare(
        "INSERT INTO support_tickets (id,merchant_id,subject,requester_ref,channel,priority) VALUES (?,?,?,?,?,?)"
      ).bind(ticketId, merchantId, subject, txt(body.requester_ref, 80) || null, channel, priority).run();
      await env.DB.prepare(
        "INSERT INTO support_messages (id,ticket_id,merchant_id,author_role,author_ref,body) VALUES (?,?,?,'owner',?,?)"
      ).bind(makeId(), ticketId, merchantId, actor, message).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "support.ticket_opened", resourceType: "support_ticket", resourceId: ticketId, metadata: { priority, channel } });
      return json({ id: ticketId, status: "open" }, 201, origin);
    }
    if (method === "GET" && key === "tickets" && verb) {
      if (!UUID_RE.test(verb)) return bad("Invalid ticket id");
      const ticket = await env.DB.prepare("SELECT id,merchant_id,subject,requester_ref,channel,priority,status,created_at,updated_at,closed_at FROM support_tickets WHERE id=?").bind(verb).first();
      if (!ticket) return bad("Ticket not found", 404);
      const messages = rows(await env.DB.prepare("SELECT id,author_role,author_ref,body,created_at FROM support_messages WHERE ticket_id=? ORDER BY created_at ASC LIMIT 200").bind(verb).all());
      return json({ ticket, messages }, 200, origin);
    }
    if (method === "POST" && key === "tickets" && verb) {
      if (!UUID_RE.test(verb)) return bad("Invalid ticket id");
      const ticket = await env.DB.prepare("SELECT id,merchant_id,status FROM support_tickets WHERE id=?").bind(verb).first();
      if (!ticket) return bad("Ticket not found", 404);
      const message = txt(body.message !== undefined ? body.message : body.body, 4000);
      if (message.length < 1) return bad("A message body is required");
      const messageId = makeId();
      await env.DB.prepare(
        "INSERT INTO support_messages (id,ticket_id,merchant_id,author_role,author_ref,body) VALUES (?,?,?,'owner',?,?)"
      ).bind(messageId, verb, ticket.merchant_id, actor, message).run();
      await env.DB.prepare("UPDATE support_tickets SET status=CASE WHEN status='closed' THEN 'open' ELSE status END, updated_at=datetime('now') WHERE id=?").bind(verb).run();
      await audit(env, { merchantId: ticket.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "support.message_added", resourceType: "support_ticket", resourceId: verb, metadata: { message_id: messageId } });
      return json({ id: messageId }, 201, origin);
    }
    if (method === "PATCH" && key === "tickets" && verb) {
      if (!UUID_RE.test(verb)) return bad("Invalid ticket id");
      const ticket = await env.DB.prepare("SELECT id,merchant_id FROM support_tickets WHERE id=?").bind(verb).first();
      if (!ticket) return bad("Ticket not found", 404);
      const status = oneOf(txt(body.status, 20), ["open", "pending", "resolved", "closed"], null);
      if (!status) return bad("status must be open, pending, resolved or closed");
      await env.DB.prepare(
        "UPDATE support_tickets SET status=?, updated_at=datetime('now'), closed_at=CASE WHEN ?='closed' THEN datetime('now') ELSE closed_at END WHERE id=?"
      ).bind(status, status, verb).run();
      await audit(env, { merchantId: ticket.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "support.ticket_status_changed", resourceType: "support_ticket", resourceId: verb, metadata: { status } });
      return json({ id: verb, status }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- disputes
  if (resource === "disputes") {
    if (method === "GET" && !key) {
      const merchantId = txt(q.get("merchant_id"), 64);
      const params = [];
      let sql = "SELECT id,merchant_id,transaction_id,provider_code,reason_code,status,response_due_at,evidence_json,created_at,updated_at FROM payment_disputes WHERE 1=1";
      if (merchantId) { sql += " AND merchant_id=?"; params.push(merchantId); }
      sql += " ORDER BY created_at DESC LIMIT ? OFFSET ?";
      params.push(limit, offset);
      return json({ disputes: rows(await env.DB.prepare(sql).bind(...params).all()) }, 200, origin);
    }
    if (method === "GET" && key && !verb) {
      if (!UUID_RE.test(key)) return bad("Invalid dispute id");
      const dispute = await env.DB.prepare("SELECT id,merchant_id,transaction_id,provider_code,reason_code,status,response_due_at,evidence_json,created_at,updated_at FROM payment_disputes WHERE id=?").bind(key).first();
      if (!dispute) return bad("Dispute not found", 404);
      let evidence = [];
      try { evidence = Array.isArray(JSON.parse(dispute.evidence_json || "{}").entries) ? JSON.parse(dispute.evidence_json || "{}").entries : []; } catch { evidence = []; }
      const { evidence_json: _omit, ...rest } = dispute;
      return json({ dispute: rest, evidence, payment_state_unchanged: true }, 200, origin);
    }
    if (method === "POST" && key && verb === "evidence") {
      if (!UUID_RE.test(key)) return bad("Invalid dispute id");
      const dispute = await env.DB.prepare("SELECT id,merchant_id,status,evidence_json FROM payment_disputes WHERE id=?").bind(key).first();
      if (!dispute) return bad("Dispute not found", 404);
      const summary = txt(body.summary, 1000);
      if (summary.length < 5) return bad("An evidence summary of at least 5 characters is required");
      const reference = txt(body.reference, 200) || null;
      const previous = (() => { try { return JSON.parse(dispute.evidence_json || "{}"); } catch { return {}; } })();
      const entries = Array.isArray(previous.entries) ? previous.entries.slice(-19) : [];
      entries.push({ summary, reference, submitted_by: actor, submitted_at: new Date().toISOString() });
      const nextStatus = dispute.status === "evidence_required" ? "submitted" : dispute.status;
      await env.DB.prepare("UPDATE payment_disputes SET evidence_json=?, status=?, updated_at=datetime('now') WHERE id=?")
        .bind(JSON.stringify({ ...previous, entries }), nextStatus, key).run();
      await audit(env, { merchantId: dispute.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "dispute.evidence_recorded", resourceType: "payment_dispute", resourceId: key, metadata: { status: nextStatus, entries: entries.length } });
      return json({ id: key, status: nextStatus, entries: entries.length, payment_state_unchanged: true }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- webhooks
  if (resource === "webhooks") {
    if (method === "GET") {
      const endpoints = rows(await env.DB.prepare(
        "SELECT e.id,e.merchant_id,e.url,e.enabled,e.created_at,(SELECT COUNT(*) FROM webhook_deliveries d WHERE d.endpoint_id=e.id) AS deliveries,(SELECT COUNT(*) FROM webhook_deliveries d WHERE d.endpoint_id=e.id AND d.status='failed') AS failed FROM webhook_endpoints e ORDER BY e.created_at DESC LIMIT ?"
      ).bind(limit).all());
      return json({ endpoints }, 200, origin);
    }
    if (method === "PATCH" && key) {
      const endpoint = await env.DB.prepare("SELECT id,merchant_id,enabled FROM webhook_endpoints WHERE id=?").bind(key).first();
      if (!endpoint) return bad("Webhook endpoint not found", 404);
      const enabled = body.enabled === true ? 1 : body.enabled === false ? 0 : null;
      if (enabled === null) return bad("enabled must be true or false");
      await env.DB.prepare("UPDATE webhook_endpoints SET enabled=? WHERE id=?").bind(enabled, key).run();
      await audit(env, { merchantId: endpoint.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "webhook.endpoint_toggled", resourceType: "webhook_endpoint", resourceId: key, metadata: { enabled: Boolean(enabled) } });
      return json({ id: key, enabled: Boolean(enabled) }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- device fleet
  if (resource === "devices") {
    if (method === "GET") {
      const devices = rows(await env.DB.prepare(
        "SELECT id,merchant_id,label,status,enrolled_at,last_seen_at,revoked_at,created_at FROM localproof_devices ORDER BY created_at DESC LIMIT ?"
      ).bind(limit).all());
      return json({ devices, observation_only: true }, 200, origin);
    }
    if (method === "POST" && key && verb === "revoke") {
      if (!UUID_RE.test(key)) return bad("Invalid device id");
      const device = await env.DB.prepare("SELECT id,merchant_id,status FROM localproof_devices WHERE id=?").bind(key).first();
      if (!device) return bad("Device not found", 404);
      if (device.status === "revoked") return json({ error: "Device is already revoked" }, 409, origin);
      if (txt(body.confirm, 20) !== "REVOKE") return bad('Type "REVOKE" in confirm to revoke a device');
      await env.DB.prepare("UPDATE localproof_devices SET status='revoked', revoked_at=datetime('now') WHERE id=?").bind(key).run();
      await audit(env, { merchantId: device.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "device.revoked", resourceType: "localproof_device", resourceId: key, metadata: { previous_status: device.status } });
      return json({ id: key, status: "revoked" }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- branding
  if (resource === "branding") {
    const merchantId = txt(method === "PUT" ? body.merchant_id : q.get("merchant_id"), 64);
    if (!merchantId) return bad("merchant_id is required");
    if (!(await merchantExists(env, merchantId))) return bad("Merchant not found", 404);
    if (method === "GET") {
      const branding = await env.DB.prepare("SELECT merchant_id,display_name,headline,accent_color,receipt_note,support_email,updated_at FROM merchant_branding WHERE merchant_id=?").bind(merchantId).first();
      return json({ branding: branding || null }, 200, origin);
    }
    if (method === "PUT") {
      const accent = txt(body.accent_color, 7) || "#b9f477";
      if (!/^#[0-9a-f]{6}$/i.test(accent)) return bad("accent_color must be a #rrggbb value");
      const supportEmail = txt(body.support_email, 254);
      if (supportEmail && !EMAIL_RE.test(supportEmail)) return bad("support_email must be a valid email");
      await env.DB.prepare(
        "INSERT INTO merchant_branding (merchant_id,display_name,headline,accent_color,receipt_note,support_email,updated_at) VALUES (?,?,?,?,?,?,datetime('now')) ON CONFLICT(merchant_id) DO UPDATE SET display_name=excluded.display_name, headline=excluded.headline, accent_color=excluded.accent_color, receipt_note=excluded.receipt_note, support_email=excluded.support_email, updated_at=datetime('now')"
      ).bind(merchantId, txt(body.display_name, 120) || null, txt(body.headline, 160) || null, accent, txt(body.receipt_note, 240) || null, supportEmail || null).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "branding.updated", resourceType: "merchant_branding", resourceId: merchantId, metadata: { accent_color: accent } });
      return json({ merchant_id: merchantId, updated: true }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- integrations
  if (resource === "integrations") {
    if (method === "GET") {
      const merchantId = txt(q.get("merchant_id"), 64);
      const params = [];
      let sql = "SELECT id,merchant_id,kind,label,endpoint_hint,status,created_at,updated_at FROM merchant_integrations WHERE 1=1";
      if (merchantId) { sql += " AND merchant_id=?"; params.push(merchantId); }
      sql += " ORDER BY created_at DESC LIMIT ?";
      params.push(limit);
      return json({ integrations: rows(await env.DB.prepare(sql).bind(...params).all()) }, 200, origin);
    }
    if (method === "POST") {
      const merchantId = txt(body.merchant_id, 64);
      if (!(await merchantExists(env, merchantId))) return bad("A valid merchant_id is required");
      const kind = oneOf(txt(body.kind, 20), ["webhook", "erp", "accounting", "crm", "analytics", "messaging", "custom"], null);
      if (!kind) return bad("Unsupported integration kind");
      const label = txt(body.label, 120);
      if (label.length < 2) return bad("label must be at least 2 characters");
      const endpointHint = txt(body.endpoint_hint, 200) || null;
      if (endpointHint && !/^https:\/\//i.test(endpointHint)) return bad("endpoint_hint must be an https URL");
      if (/secret|token|password|key/i.test(JSON.stringify(body.config || {}))) return bad("Do not store credentials in integration config; use the secret store");
      const integrationId = makeId();
      await env.DB.prepare(
        "INSERT INTO merchant_integrations (id,merchant_id,kind,label,endpoint_hint,config_json) VALUES (?,?,?,?,?,?)"
      ).bind(integrationId, merchantId, kind, label, endpointHint, JSON.stringify(body.config && typeof body.config === "object" ? body.config : {})).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "integration.created", resourceType: "merchant_integration", resourceId: integrationId, metadata: { kind } });
      return json({ id: integrationId, kind, label }, 201, origin);
    }
    if (method === "PATCH" && key) {
      const row = await env.DB.prepare("SELECT id,merchant_id FROM merchant_integrations WHERE id=?").bind(key).first();
      if (!row) return bad("Integration not found", 404);
      const status = oneOf(txt(body.status, 20), ["active", "inactive", "revoked"], null);
      if (!status) return bad("status must be active, inactive or revoked");
      await env.DB.prepare("UPDATE merchant_integrations SET status=?, updated_at=datetime('now') WHERE id=?").bind(status, key).run();
      await audit(env, { merchantId: row.merchant_id, actor, action: PREMIUM_AUDIT_PREFIX + "integration.status_changed", resourceType: "merchant_integration", resourceId: key, metadata: { status } });
      return json({ id: key, status }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- UPI mandates (provider-gated)
  if (resource === "mandates") {
    if (method === "GET") {
      const mandates = rows(await env.DB.prepare(
        "SELECT id,merchant_id,customer_ref,umn,amount_minor,frequency,provider_code,status,next_debit_at,created_at FROM upi_mandates ORDER BY created_at DESC LIMIT ?"
      ).bind(limit).all());
      const adapterConfigured = String(env.UPI_MANDATE_PROVIDER_ADAPTER || "") === "configured";
      return json({ mandates, provider_configured: adapterConfigured, activation_available: adapterConfigured }, 200, origin);
    }
    if (method === "POST") {
      if (String(env.UPI_MANDATE_PROVIDER_ADAPTER || "") !== "configured") {
        await audit(env, { merchantId: null, actor, action: "premium.mandate.refused", resourceType: "upi_mandate", resourceId: null, metadata: { reason: "provider_not_configured" } });
        return json({
          error: "UPI mandate creation is unavailable: no mandate provider adapter is configured",
          reason: "provider_not_configured",
          requires: "A supported mandate/autopay provider onboarding plus UPI_MANDATE_PROVIDER_ADAPTER=configured",
          rows_written: 0
        }, 503, origin);
      }
      return json({ error: "Mandate creation requires the provider adapter integration", reason: "adapter_incomplete" }, 501, origin);
    }
  }

  // ---------------------------------------------------------------- loyalty (points only)
  if (resource === "loyalty") {
    const merchantId = txt(method === "POST" ? body.merchant_id : q.get("merchant_id"), 64);
    if (method === "GET") {
      if (!merchantId) return bad("merchant_id is required");
      const accounts = rows(await env.DB.prepare(
        "SELECT merchant_id,customer_ref,points_balance,lifetime_earned,updated_at FROM loyalty_accounts WHERE merchant_id=? ORDER BY points_balance DESC LIMIT ?"
      ).bind(merchantId, limit).all());
      const recent = rows(await env.DB.prepare(
        "SELECT id,customer_ref,delta_points,reason,actor,created_at FROM loyalty_points_ledger WHERE merchant_id=? ORDER BY created_at DESC LIMIT ?"
      ).bind(merchantId, Math.min(limit, 25)).all());
      return json({ accounts, recent, stored_value: false }, 200, origin);
    }
    if (method === "POST") {
      if (!(await merchantExists(env, merchantId))) return bad("A valid merchant_id is required");
      const customerRef = txt(body.customer_ref, 80);
      if (customerRef.length < 2) return bad("customer_ref is required");
      const delta = intOrNull(body.delta_points);
      if (!delta || delta === 0) return bad("delta_points must be a non-zero integer");
      if (Math.abs(delta) > 100000) return bad("delta_points is out of range");
      const reason = txt(body.reason, 160);
      if (reason.length < 3) return bad("reason must be at least 3 characters");
      const account = await env.DB.prepare("SELECT points_balance FROM loyalty_accounts WHERE merchant_id=? AND customer_ref=?").bind(merchantId, customerRef).first();
      const current = Number((account && account.points_balance) || 0);
      const next = current + delta;
      if (next < 0) return json({ error: "Points balance cannot go negative", balance: current }, 409, origin);
      await env.DB.prepare(
        "INSERT INTO loyalty_accounts (merchant_id,customer_ref,points_balance,lifetime_earned,updated_at) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(merchant_id,customer_ref) DO UPDATE SET points_balance=excluded.points_balance, lifetime_earned=lifetime_earned + CASE WHEN excluded.lifetime_earned>0 THEN excluded.lifetime_earned ELSE 0 END, updated_at=datetime('now')"
      ).bind(merchantId, customerRef, next, delta > 0 ? delta : 0).run();
      const ledgerId = makeId();
      await env.DB.prepare("INSERT INTO loyalty_points_ledger (id,merchant_id,customer_ref,delta_points,reason,actor) VALUES (?,?,?,?,?,?)")
        .bind(ledgerId, merchantId, customerRef, delta, reason, actor).run();
      await audit(env, { merchantId, actor, action: PREMIUM_AUDIT_PREFIX + "loyalty.points_adjusted", resourceType: "loyalty_account", resourceId: customerRef, metadata: { delta_points: delta, balance_after: next } });
      return json({ customer_ref: customerRef, points_balance: next, ledger_id: ledgerId, stored_value: false }, 200, origin);
    }
  }

  // ---------------------------------------------------------------- settlements (derived, read-only)
  if (resource === "settlements" && method === "GET") {
    const byStatus = rows(await env.DB.prepare(
      "SELECT status, COUNT(*) AS n, COALESCE(SUM(amount_minor),0) AS total_minor FROM transactions GROUP BY status"
    ).all());
    const reconciliation = rows(await env.DB.prepare(
      "SELECT status, reason_code, COUNT(*) AS n FROM reconciliation_cases GROUP BY status, reason_code"
    ).all());
    return json({
      transactions_by_status: byStatus,
      reconciliation,
      policy: {
        paynex_holds_funds: false,
        settlement_mode: "merchant_owned_external_account",
        ledger_equals_bank_balance: false,
        bank_verified_supported: false,
        note: "PAYNEX never holds, pools or settles customer funds. Settlement happens in the merchant's own UPI/bank account; these figures are bookkeeping only."
      }
    }, 200, origin);
  }


  // ---------------------------------------------------------------- links (read-only)
  if (resource === "links" && method === "GET") {
    const status = oneOf(txt(q.get("status"), 20), ["active", "disabled", "expired"], "");
    const merchantId = txt(q.get("merchant_id"), 64);
    const where = [];
    const binds = [];
    if (status) { where.push("l.status = ?"); binds.push(status); }
    if (merchantId) { where.push("l.merchant_id = ?"); binds.push(merchantId); }
    const clause = where.length ? " WHERE " + where.join(" AND ") : "";
    const list = rows(await env.DB.prepare(
      "SELECT l.id, l.merchant_id, m.business_name, l.title, l.description, l.amount_minor, l.currency, l.status, l.expires_at, l.created_at" +
      " FROM payment_links l LEFT JOIN merchants m ON m.id = l.merchant_id" + clause +
      " ORDER BY l.created_at DESC LIMIT ? OFFSET ?"
    ).bind(...binds, limit, offset).all());
    const totals = await env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END),0) AS active FROM payment_links l" + clause
    ).bind(...binds).first();
    return json({ links: list, total: Number((totals && totals.n) || 0), active: Number((totals && totals.active) || 0), limit, offset }, 200, origin);
  }

  // ---------------------------------------------------------------- personal collection (read-only)
  if (resource === "collection" && method === "GET") {
    const profiles = rows(await env.DB.prepare(
      "SELECT p.merchant_id, m.business_name, p.upi_id, p.payee_name, p.enabled, p.daily_cap_minor, p.monthly_cap_minor," +
      " p.max_order_minor, p.max_open_orders, p.allowlist_only, p.sweep_interval_hours, p.last_sweep_at, p.created_at" +
      " FROM personal_collection_profiles p LEFT JOIN merchants m ON m.id = p.merchant_id ORDER BY p.created_at DESC LIMIT ? OFFSET ?"
    ).bind(limit, offset).all());
    const linkCount = await env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END),0) AS enabled FROM personal_collection_checkout_links"
    ).first();
    const orderCount = await env.DB.prepare(
      "SELECT status, COUNT(*) AS n FROM personal_collection_orders GROUP BY status"
    ).all();
    return json({
      profiles,
      checkout_links: { total: Number((linkCount && linkCount.n) || 0), enabled: Number((linkCount && linkCount.enabled) || 0) },
      orders_by_status: rows(orderCount),
      policy: {
        mode: "direct_merchant_upi",
        paynex_holds_funds: false,
        bank_verified_supported: false,
        note: "Collection happens directly into the merchant's own UPI account. PAYNEX never holds, pools or settles customer funds."
      }
    }, 200, origin);
  }

  // ---------------------------------------------------------------- checkout configuration (read-only)
  if (resource === "checkout" && method === "GET") {
    const preferences = rows(await env.DB.prepare(
      "SELECT p.merchant_id, m.business_name, p.unique_paise_enabled, p.max_offset_paise, p.updated_at" +
      " FROM merchant_checkout_preferences p LEFT JOIN merchants m ON m.id = p.merchant_id" +
      " ORDER BY p.updated_at DESC LIMIT ? OFFSET ?"
    ).bind(limit, offset).all());
    const sessions = await env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN expires_at > datetime('now') THEN 1 ELSE 0 END),0) AS live FROM checkout_sessions"
    ).first();
    return json({
      preferences,
      sessions: { total: Number((sessions && sessions.n) || 0), live: Number((sessions && sessions.live) || 0) },
      note: "Checkout preferences are merchant-owned. The Owner console shows configuration only and cannot change merchant pricing."
    }, 200, origin);
  }

  // ---------------------------------------------------------------- api key inventory (metadata only)
  if (resource === "keys" && method === "GET") {
    const list = rows(await env.DB.prepare(
      "SELECT k.id, k.merchant_id, m.business_name, k.label, k.last_used_at, k.revoked_at, k.created_at" +
      " FROM api_keys k LEFT JOIN merchants m ON m.id = k.merchant_id ORDER BY k.created_at DESC LIMIT ? OFFSET ?"
    ).bind(limit, offset).all());
    const totals = await env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END),0) AS live FROM api_keys"
    ).first();
    return json({
      keys: list,
      total: Number((totals && totals.n) || 0),
      live: Number((totals && totals.live) || 0),
      note: "Only key metadata is returned. Key hashes and raw keys are never exposed, and the Owner console cannot create or revoke merchant keys."
    }, 200, origin);
  }

  // ---------------------------------------------------------------- payment recovery (read-only)
  if (resource === "recovery" && method === "GET") {
    const runs = rows(await env.DB.prepare(
      "SELECT r.id, r.merchant_id, m.business_name, r.trigger, r.status, r.started_at, r.finished_at, r.expired_orders," +
      " r.matched, r.ambiguous, r.pending_orders, r.unmatched_credits, r.reminders_created" +
      " FROM personal_sweep_runs r LEFT JOIN merchants m ON m.id = r.merchant_id ORDER BY r.started_at DESC LIMIT ? OFFSET ?"
    ).bind(limit, offset).all());
    const reminders = await env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN acknowledged_at IS NULL THEN 1 ELSE 0 END),0) AS open FROM personal_sweep_reminders"
    ).first();
    return json({
      runs,
      reminders: { total: Number((reminders && reminders.n) || 0), open: Number((reminders && reminders.open) || 0) },
      note: "Sweep runs match incoming credits against open orders. A match is reconciliation evidence, not bank confirmation."
    }, 200, origin);
  }

  // ---------------------------------------------------------------- export inventory (read-only)
  if (resource === "exports" && method === "GET") {
    const datasets = [
      ["transactions", "transactions"],
      ["orders", "orders"],
      ["payment_links", "payment_links"],
      ["payment_attempts", "payment_attempts"],
      ["reconciliation_cases", "reconciliation_cases"],
      ["refund_requests", "refund_requests"],
      ["billing_invoices", "billing_invoices"],
      ["audit_logs", "audit_logs"]
    ];
    const inventory = [];
    for (const [name, table] of datasets) {
      const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM " + table).first();
      inventory.push({ dataset: name, rows: Number((row && row.n) || 0) });
    }
    await audit(env, {
      actor,
      action: "premium.exports.inspect",
      resourceType: "export_inventory",
      metadata: { datasets: inventory.length }
    });
    return json({
      datasets: inventory,
      note: "Row counts only. File generation and download are not enabled in the Owner console; use the audited statement and reconciliation tooling for regulated extracts."
    }, 200, origin);
  }

  // ---------------------------------------------------------------- tax and commission signals (read-only)
  if (resource === "tax" && method === "GET") {
    const invoices = rows(await env.DB.prepare(
      "SELECT status, COUNT(*) AS n, COALESCE(SUM(subtotal_minor),0) AS total_minor FROM billing_invoices GROUP BY status"
    ).all());
    const commission = await env.DB.prepare(
      "SELECT COALESCE(SUM(amount_minor),0) AS total_minor, COUNT(*) AS n FROM commission_ledger"
    ).first();
    const journal = await env.DB.prepare(
      "SELECT status, COUNT(*) AS n FROM billing_journal_state GROUP BY status"
    ).all();
    return json({
      invoices_by_status: invoices,
      commission_ledger: { total_minor: Number((commission && commission.total_minor) || 0), entries: Number((commission && commission.n) || 0) },
      journal_state: rows(journal),
      note: "Figures are bookkeeping derived from PAYNEX invoices and commission entries. They are not a tax filing and not a bank balance."
    }, 200, origin);
  }

  // ---------------------------------------------------------------- backup status (read-only)
  // Backup and restore stay operator actions. This resource reports the real, queryable
  // state the owner console may show: exportable dataset sizes plus an explicit statement
  // that the app performs no backup or restore. It never returns a backup file, a D1
  // credential or a restore token.
  if (resource === "backup" && method === "GET") {
    const datasets = {};
    for (const table of ["merchants", "payment_links", "payment_attempts", "orders", "ledger_entries", "audit_logs"]) {
      const row = await env.DB.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first();
      datasets[table] = row ? Number(row.total) || 0 : 0;
    }
    return json({
      in_app_backup: false,
      in_app_restore: false,
      operator_managed: true,
      runbook: "docs/ROLLBACK-RUNBOOK-v1.0.0.md",
      operator_actions: [
        "Create the D1 export from the operator workstation before any migration or deploy.",
        "Verify the export opens and contains the expected tables before treating it as a backup.",
        "Restore only with owner approval, into a staging database first.",
      ],
      never_returned: ["backup files", "database credentials", "restore tokens"],
      exportable_datasets: datasets,
      policy: "PAYNEX never exposes backup artefacts through the API. Restore is a deliberate operator action."
    }, 200, origin);
  }

  return json({ error: "Premium module route not found" }, 404, origin);
}
