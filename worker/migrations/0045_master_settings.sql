-- Master backend (Stage 1.6): owner settings, pause mode, caps/targets,
-- multi-UPI accounts, customers/VIP/block, tags, parser rules, checkout
-- branding, receipt template and encrypted Telegram config.
-- Additive and idempotent: CREATE TABLE/INDEX IF NOT EXISTS only.
-- Apply once (deploy workflows probe owner_settings before applying).
-- Honesty invariants unchanged: nothing here confirms a payment or sets
-- bank_verified. Paise offset is OFF by default (paise_offset_enabled=0)
-- and is always calculated server-side when the owner enables it.

CREATE TABLE IF NOT EXISTS owner_settings (
  id TEXT PRIMARY KEY CHECK(id = 'owner'),
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  -- Pause mode: blocks new live collection orders / checkout claims.
  paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1)),
  pause_reason TEXT,
  paused_at TEXT,
  -- Caps mirror owner_profile caps (settings API syncs both); targets are
  -- progress goals only and never block collection.
  daily_cap_minor INTEGER NOT NULL DEFAULT 200000 CHECK(daily_cap_minor > 0),
  monthly_cap_minor INTEGER NOT NULL DEFAULT 2000000 CHECK(monthly_cap_minor > 0),
  max_order_minor INTEGER NOT NULL DEFAULT 200000 CHECK(max_order_minor > 0),
  max_open_orders INTEGER NOT NULL DEFAULT 20 CHECK(max_open_orders BETWEEN 1 AND 100),
  daily_target_minor INTEGER NOT NULL DEFAULT 0 CHECK(daily_target_minor >= 0),
  monthly_target_minor INTEGER NOT NULL DEFAULT 0 CHECK(monthly_target_minor >= 0),
  -- Paise offset: optional, OFF by default, server-calculated 1..max.
  paise_offset_enabled INTEGER NOT NULL DEFAULT 0 CHECK(paise_offset_enabled IN (0,1)),
  paise_offset_max INTEGER NOT NULL DEFAULT 9 CHECK(paise_offset_max BETWEEN 1 AND 9),
  -- Owner correction: trusted LocalProof notification auto-confirm.
  -- ON by default (owner decision, risk note shown in API/settings);
  -- only owner-enabled trusted UPI/bank packages, exact amount, unique
  -- UTR (or no-UTR newest-pending-before-observed), pending and
  -- unexpired. bank_verified stays 0; label is
  -- 'Auto-confirmed Notification matched'.
  auto_confirm_notification_enabled INTEGER NOT NULL DEFAULT 1 CHECK(auto_confirm_notification_enabled IN (0,1)),
  trusted_notification_packages_json TEXT NOT NULL DEFAULT '["com.google.android.apps.nbu.paisa.user","com.phonepe.app","net.one97.paytm","indwin.c3.shareapp","in.org.npci.upiapp"]',
  -- App appearance / behaviour sync (owner app reads these back).
  theme TEXT NOT NULL DEFAULT 'cosmic_cyan_violet',
  layout TEXT NOT NULL DEFAULT 'standard',
  tts_enabled INTEGER NOT NULL DEFAULT 0 CHECK(tts_enabled IN (0,1)),
  tts_language TEXT NOT NULL DEFAULT 'en',
  tts_rate REAL NOT NULL DEFAULT 1.0 CHECK(tts_rate BETWEEN 0.5 AND 2.0),
  qr_card_style TEXT NOT NULL DEFAULT 'premium_glass',
  -- Checkout branding + receipt template (text only, escaped at render).
  branding_display_name TEXT,
  branding_headline TEXT,
  branding_accent_color TEXT NOT NULL DEFAULT '#00CFFF',
  branding_logo_text TEXT,
  branding_support_text TEXT,
  receipt_template TEXT,
  receipt_footer TEXT,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Multi-UPI: saved personal UPI accounts. Exactly one may be active; the
-- active row mirrors owner_profile. Switching resets collection_enabled
-- until the owner re-confirms (enforced in the API, not here).
CREATE TABLE IF NOT EXISTS owner_upi_accounts (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  label TEXT NOT NULL,
  upi_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0 CHECK(is_active IN (0,1)),
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id, upi_id)
);
CREATE INDEX IF NOT EXISTS idx_owner_upi_accounts_merchant
  ON owner_upi_accounts(merchant_id, is_active, created_at DESC);

-- Customers keyed by the customer_ref already carried on orders.
CREATE TABLE IF NOT EXISTS owner_customers (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  customer_ref TEXT NOT NULL,
  display_name TEXT,
  phone TEXT,
  email TEXT,
  notes TEXT,
  is_vip INTEGER NOT NULL DEFAULT 0 CHECK(is_vip IN (0,1)),
  is_blocked INTEGER NOT NULL DEFAULT 0 CHECK(is_blocked IN (0,1)),
  blocked_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id, customer_ref)
);
CREATE INDEX IF NOT EXISTS idx_owner_customers_merchant
  ON owner_customers(merchant_id, is_blocked, is_vip, created_at DESC);

CREATE TABLE IF NOT EXISTS owner_tags (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  name TEXT NOT NULL,
  color TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(merchant_id, name)
);

CREATE TABLE IF NOT EXISTS owner_order_tags (
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  order_id TEXT NOT NULL,
  tag_id TEXT NOT NULL REFERENCES owner_tags(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(order_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_owner_order_tags_tag
  ON owner_order_tags(merchant_id, tag_id, order_id);

-- LocalProof / notification parser rules. A rule never confirms anything;
-- it only labels direction/app and extracts amount/UTR candidates.
CREATE TABLE IF NOT EXISTS owner_parser_rules (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  name TEXT NOT NULL,
  source_package TEXT,
  app_label TEXT,
  direction TEXT NOT NULL DEFAULT 'credit' CHECK(direction IN ('credit','debit','unknown')),
  amount_regex TEXT,
  utr_regex TEXT,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1)),
  trusted INTEGER NOT NULL DEFAULT 0 CHECK(trusted IN (0,1)),
  priority INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_parser_rules_merchant
  ON owner_parser_rules(merchant_id, enabled, priority);

-- Telegram config: bot token is AES-GCM encrypted under
-- env.WEBHOOK_ENCRYPTION_KEY (iv||ciphertext base64, same packing as
-- webhook secrets) and is never returned by any API.
CREATE TABLE IF NOT EXISTS owner_telegram_config (
  id TEXT PRIMARY KEY CHECK(id = 'owner'),
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  chat_id TEXT,
  bot_token_encrypted TEXT,
  notify_observed INTEGER NOT NULL DEFAULT 1 CHECK(notify_observed IN (0,1)),
  notify_confirmed INTEGER NOT NULL DEFAULT 1 CHECK(notify_confirmed IN (0,1)),
  last_sent_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS owner_telegram_logs (
  id TEXT PRIMARY KEY,
  merchant_id TEXT NOT NULL DEFAULT 'owner-singleton',
  event_type TEXT NOT NULL,
  order_id TEXT,
  status TEXT NOT NULL CHECK(status IN ('sent','failed','skipped')),
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_owner_telegram_logs_merchant
  ON owner_telegram_logs(merchant_id, created_at DESC);
