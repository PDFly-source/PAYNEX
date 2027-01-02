/**
 * Public checkout path for the personal collection lane.
 *
 * This is the only unauthenticated way to create a personal collection order. It is
 * deliberately narrow:
 *
 *  - The caller cannot choose an amount. The amount and the customer reference come
 *    from a link the owner minted, so caps, allowlist and offsets behave exactly as
 *    they do for an owner-created order.
 *  - Each link has a use budget and an optional expiry, and a use is reserved before
 *    an order is attempted and released again if the order is refused.
 *  - The order status is readable only through a random public token, and the view
 *    carries no merchant id, no internal customer reference and no observation ids.
 *  - Nothing here can reach `confirmed`. A public read can never attest a payment.
 */
import { createPersonalOrder } from "./personal-lane.js";
import { buildUpiIntent, simplifyUpiIntent } from "./providers/upi-intent.js";
import { checkLinkUsable, newPublicToken, publicOrderView } from "./public-link.js";

const PUBLIC_PREFIX = "/api/v1/personal/public/";
const LINK_RE = /^\/api\/v1\/personal\/public\/checkout\/([A-Za-z0-9_-]{16,80})(\/orders)?$/;
const ORDER_RE = /^\/api\/v1\/personal\/public\/orders\/([A-Za-z0-9_-]{16,80})$/;

const ORDER_COLUMNS = `id,merchant_id,reference,base_amount_minor,offset_paise,payable_amount_minor,currency,
  note,status,expires_at,observed_at,confirmed_at,created_at`;

export async function handlePublicCheckoutRequest(request, env, origin, json) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith(PUBLIC_PREFIX)) return null;
  const respond = (data, status = 200) => json(data, status, origin);

  const linkMatch = path.match(LINK_RE);
  const orderMatch = path.match(ORDER_RE);

  // ---- read a link (no order created) ----
  if (linkMatch && !linkMatch[2] && request.method === "GET") {
    const link = await env.DB.prepare(
      "SELECT token,label,base_amount_minor,customer_ref,note,enabled,max_uses,uses,expires_at FROM personal_collection_checkout_links WHERE token=?"
    ).bind(linkMatch[1]).first();
    const usability = checkLinkUsable(link);
    if (!usability.usable) {
      return respond({ available: false, reason: usability.reason, lane: "personal_collection", bank_verified: false }, usability.status);
    }
    return respond({
      available: true,
      label: link.label || null,
      note: link.note || null,
      base_amount_minor: Number(link.base_amount_minor),
      currency: "INR",
      uses_remaining: Math.max(0, Number(link.max_uses) - Number(link.uses)),
      expires_at: link.expires_at || null,
      lane: "personal_collection",
      bank_verified: false,
      note_for_payer: "You pay the exact amount shown, including the paise adjustment, so the payment can be matched to this request."
    }, 200);
  }

  // ---- create one order from a link ----
  if (linkMatch && linkMatch[2] === "/orders" && request.method === "POST") {
    const token = linkMatch[1];
    const link = await env.DB.prepare(
      "SELECT * FROM personal_collection_checkout_links WHERE token=?"
    ).bind(token).first();
    const usability = checkLinkUsable(link);
    if (!usability.usable) {
      return respond({ error: "This payment link is not available", reason: usability.reason }, usability.status);
    }

    // Reserve a use atomically so two payers cannot both consume the last slot.
    const reserved = await env.DB.prepare(
      `UPDATE personal_collection_checkout_links
          SET uses=uses+1, updated_at=datetime('now')
        WHERE token=? AND enabled=1 AND uses<max_uses
          AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`
    ).bind(token).run();
    if (Number(reserved.meta?.changes || 0) !== 1) {
      return respond({ error: "This payment link is not available", reason: "link_unavailable" }, 410);
    }

    const created = await createPersonalOrder(env, {
      merchantId: link.merchant_id,
      amountMinor: Number(link.base_amount_minor),
      customerRef: link.customer_ref,
      note: link.note || link.label || null
    });
    if (!created.ok) {
      await env.DB.prepare(
        "UPDATE personal_collection_checkout_links SET uses=max(uses-1,0), updated_at=datetime('now') WHERE token=?"
      ).bind(token).run();
      return respond(created.body, created.status);
    }

    const publicToken = newPublicToken();
    await env.DB.prepare(
      "INSERT INTO personal_collection_public_orders (public_token,order_id,merchant_id,checkout_link_id) VALUES (?,?,?,?)"
    ).bind(publicToken, created.body.order_id, link.merchant_id, link.id).run();

    return respond({
      ...created.body,
      public_token: publicToken,
      status_url: "/api/v1/personal/public/orders/" + publicToken,
      note: "Pay the exact amount including paise. This order becomes observed_paid only from a signed device observation and confirmed only after the owner attests the credit."
    }, 201);
  }

  // ---- read one order by its public token ----
  if (orderMatch && request.method === "GET") {
    const mapping = await env.DB.prepare(
      "SELECT order_id,merchant_id FROM personal_collection_public_orders WHERE public_token=?"
    ).bind(orderMatch[1]).first();
    if (!mapping) return respond({ error: "Order not found" }, 404);

    await env.DB.prepare(
      "UPDATE personal_collection_orders SET status='expired' WHERE id=? AND merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
    ).bind(mapping.order_id, mapping.merchant_id).run();

    const order = await env.DB.prepare(
      `SELECT ${ORDER_COLUMNS} FROM personal_collection_orders WHERE id=? AND merchant_id=?`
    ).bind(mapping.order_id, mapping.merchant_id).first();
    if (!order) return respond({ error: "Order not found" }, 404);

    let upiIntent = null;
    if (String(order.status) === "pending") {
      const profile = await env.DB.prepare(
        "SELECT upi_id,payee_name FROM personal_collection_profiles WHERE merchant_id=?"
      ).bind(mapping.merchant_id).first();
      if (profile) {
        try {
          upiIntent = buildUpiIntent({
            upiId: profile.upi_id,
            payeeName: profile.payee_name,
            amountMinor: Number(order.payable_amount_minor),
            currency: "INR",
            transactionId: order.reference
          });
        } catch {
          upiIntent = null;
        }
      }
    }

    return respond({
      order: publicOrderView(order, { upiIntent, upiOpenIntent: upiIntent ? simplifyUpiIntent(upiIntent) : null }),
      lane: "personal_collection",
      bank_verified: false
    }, 200);
  }

  return respond({ error: "Unknown public checkout route" }, 404);
}
