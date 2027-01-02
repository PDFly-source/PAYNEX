package com.paynex.owner

import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec

/** Pure Stage-1.5 logic (no Android UI) so it stays JVM-unit-testable. */
object Stage15Core {

    // ---------- LocalProof notification parsing ----------

    data class ParsedCredit(
        val amountMinor: Long,
        val utr: String,
        val appPackage: String,
        val rawTitle: String
    )

    private val OTP_HINT = Regex("(?i)\\b(otp|one[- ]?time (password|code)|verification code|do not share)\\b")
    private val CREDIT_HINT = Regex(
        "(?i)\\b(received|credited|credit|added to|payment received|you received|money received|deposited|deposit|you've got|you got)\\b"
    )
    // Balance amounts ("Avl Bal \u20B922.70", "balance is \u20B91,000") are
    // never the credit amount, even when they appear in the same text.
    private val BALANCE_CONTEXT = Regex("(?i)(avl\\.?\\s*bal|available balance|balance|bal\\.?)\\s*(is|:)?\\s*$")
    private val DEBIT_HINT = Regex("(?i)\\b(debited|sent to|paid to|payment successful to|withdrawn)\\b")
    private val AMOUNT_RE = Regex("(?i)(?:₹|rs\\.?|inr)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)")
    private val UTR_RE = Regex("(?i)(?:utr|ref(?:erence)?(?:\\s*(?:no\\.?|number|id))?|txn(?:\\s*id)?|transaction id)\\s*[:#\\-]?\\s*([A-Za-z0-9]{8,22})")
    private val BARE_UTR_RE = Regex("\\b([0-9]{12})\\b")

    /** Parse outcome with the ignore reason, for listener diagnostics. */
    data class ParseResult(val parsed: ParsedCredit?, val ignoreReason: String?)

    /**
     * Parse a UPI *credit* notification. Returns null for OTPs, debits, and
     * anything without a clear credit amount. Never extracts OTP codes:
     * OTP-looking notifications are rejected before any amount scan.
     */
    fun parseCreditNotification(
        appPackage: String,
        title: String,
        text: String,
        rules: List<ParserRule> = emptyList()
    ): ParsedCredit? = parseCreditNotificationWithReason(appPackage, title, text, rules).parsed

    fun parseCreditNotificationWithReason(
        appPackage: String,
        title: String,
        text: String,
        rules: List<ParserRule> = emptyList()
    ): ParseResult {
        val combined = listOf(title, text).joinToString(" ").trim()
        if (combined.isBlank()) return ParseResult(null, "blank_notification_text")
        if (OTP_HINT.containsMatchIn(combined)) return ParseResult(null, "otp_rejected")

        // Owner parser rules run first: a matching enabled rule can supply
        // the amount/UTR capture groups for apps with unusual wording.
        for (rule in rules) {
            if (!rule.enabled) continue
            if (rule.appPackage.isNotBlank() && rule.appPackage != appPackage) continue
            val amount = rule.amountRegex.takeIf { it.isNotBlank() }?.let { pattern ->
                runCatching { Regex(pattern).find(combined)?.groupValues?.getOrNull(1) }.getOrNull()
            }
            if (amount != null) {
                val minor = amount.replace(",", "").let { OwnerCore.parseAmountToMinor(it) }
                if (minor != null) {
                    val utr = rule.utrRegex.takeIf { it.isNotBlank() }?.let { pattern ->
                        runCatching { Regex(pattern).find(combined)?.groupValues?.getOrNull(1) }.getOrNull()
                    }?.trim().orEmpty()
                    return ParseResult(ParsedCredit(minor, utr, appPackage, title.trim()), null)
                }
            }
        }

        if (!CREDIT_HINT.containsMatchIn(combined)) {
            return ParseResult(null, "no_credit_wording")
        }
        if (DEBIT_HINT.containsMatchIn(combined) &&
            !Regex("(?i)credited|received|deposited|you've got").containsMatchIn(combined)
        ) {
            return ParseResult(null, "debit_notification")
        }
        // First amount that is NOT a balance figure. Slice example:
        // "You've got \u20B91 from ... Avl Bal \u20B922.70" -> \u20B91, not \u20B922.70.
        val amountMatch = AMOUNT_RE.findAll(combined).firstOrNull { match ->
            val before = combined.substring(maxOf(0, match.range.first - 28), match.range.first)
            !BALANCE_CONTEXT.containsMatchIn(before)
        } ?: return ParseResult(null, "no_credit_amount_balance_only_or_missing")
        val minor = OwnerCore.parseAmountToMinor(
            amountMatch.groupValues[1].replace(",", "")
        ) ?: return ParseResult(null, "amount_unparseable")
        val utr = UTR_RE.find(combined)?.groupValues?.getOrNull(1)?.trim()
            ?: BARE_UTR_RE.find(combined)?.groupValues?.getOrNull(1)?.trim()
            ?: ""
        return ParseResult(ParsedCredit(minor, utr, appPackage, title.trim()), null)
    }

    /**
     * Combine EVERY text-bearing notification extra (title, big title,
     * text, big text, sub/summary/info text, inbox text-lines) into one
     * parseable string. The old listener took only the FIRST non-blank of
     * bigText/text/subText: when bigText held a promo/"tap to view" line
     * (or the amount lived only in EXTRA_TEXT_LINES inbox style), the
     * credit amount was never seen and the order stayed pending.
     * Duplicate lines are collapsed so balance figures are not repeated.
     */
    fun combineNotificationText(parts: List<String?>): String =
        parts.map { it?.trim().orEmpty() }
            .filter { it.isNotBlank() }
            .distinct()
            .joinToString(". ")

    /**
     * Local dedupe key for one posted notification credit. Same package +
     * post time + amount + UTR seen again (listener reconnect rescan, or
     * an update re-post) is the same credit and must not queue twice;
     * a genuinely new credit has a new post time.
     */
    fun notificationDedupeKey(
        appPackage: String, postTimeMs: Long, amountMinor: Long, utr: String
    ): String = "$appPackage|$postTimeMs|$amountMinor|${utr.trim().uppercase()}"

    fun maskUtr(utr: String): String = when {
        utr.length <= 4 -> utr
        else -> "••••" + utr.takeLast(4)
    }

    // ---------- Time ----------

    /** Parse a server timestamp (ISO with offset/Z, or UTC "yyyy-MM-dd HH:mm:ss"). */
    fun parseInstant(raw: String?): Instant? {
        val value = OwnerCore.cleanNullableString(raw)
        if (value.isEmpty()) return null
        runCatching { return OffsetDateTime.parse(value).toInstant() }
        runCatching { return Instant.parse(value) }
        val trimmed = value.replace(Regex("\\.(\\d{3})\\d+"), ".$1")
        val patterns = listOf(
            "yyyy-MM-dd HH:mm:ss.SSS", "yyyy-MM-dd HH:mm:ss", "yyyy-MM-dd HH:mm",
            "yyyy-MM-dd'T'HH:mm:ss.SSS", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm"
        )
        for (pattern in patterns) {
            runCatching {
                return LocalDateTime.parse(trimmed, DateTimeFormatter.ofPattern(pattern, Locale.US))
                    .toInstant(ZoneOffset.UTC)
            }
        }
        return null
    }

    /** "12m 30s left" / "Expired 3m ago" / "" when unknown. */
    fun countdownLabel(expiresAt: String?, now: Instant = Instant.now()): String {
        val expiry = parseInstant(expiresAt) ?: return ""
        val seconds = expiry.epochSecond - now.epochSecond
        val abs = kotlin.math.abs(seconds)
        val label = when {
            abs >= 3600 -> "${abs / 3600}h ${(abs % 3600) / 60}m"
            abs >= 60 -> "${abs / 60}m ${abs % 60}s"
            else -> "${abs}s"
        }
        return if (seconds >= 0) "$label left" else "Expired $label ago"
    }

    fun isWithinDays(createdAt: String?, days: Int, now: Instant = Instant.now()): Boolean {
        if (days <= 0) return true
        val instant = parseInstant(createdAt) ?: return false
        return instant.epochSecond >= now.epochSecond - days * 86400L
    }

    fun isTodayIst(createdAt: String?, now: Instant = Instant.now()): Boolean {
        val instant = parseInstant(createdAt) ?: return false
        val zone = java.time.ZoneId.of("Asia/Kolkata")
        return instant.atZone(zone).toLocalDate() == now.atZone(zone).toLocalDate()
    }

    // ---------- Money analytics ----------

    fun percentOf(part: Long, whole: Long): Float =
        if (whole <= 0L) 0f else (part.toFloat() / whole.toFloat()).coerceIn(0f, 1f)

    /** Confirmed / (confirmed + rejected + expired) as 0..100, null when no finished orders. */
    fun successRatePercent(confirmed: Int, rejected: Int, expired: Int): Int? {
        val finished = confirmed + rejected + expired
        if (finished == 0) return null
        return Math.round(confirmed * 100f / finished)
    }

    fun csvEscape(value: String): String =
        if (value.any { it == ',' || it == '"' || it == '\n' }) "\"" + value.replace("\"", "\"\"") + "\"" else value

    // ---------- Crypto: HMAC, PIN, backup ----------

    fun hmacSha256Hex(secret: String, payload: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(payload.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    fun sha256Hex(value: String): String =
        MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    private fun pbkdf2(password: CharArray, salt: ByteArray, iterations: Int, keyBits: Int): ByteArray {
        val spec = PBEKeySpec(password, salt, iterations, keyBits)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    /** Returns "saltB64:hashB64". PIN itself is never stored. */
    fun hashPin(pin: String): String {
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val hash = pbkdf2(pin.toCharArray(), salt, 120_000, 256)
        val enc = Base64.getEncoder()
        return enc.encodeToString(salt) + ":" + enc.encodeToString(hash)
    }

    fun verifyPin(pin: String, stored: String): Boolean {
        val parts = stored.split(":")
        if (parts.size != 2) return false
        return try {
            val dec = Base64.getDecoder()
            val salt = dec.decode(parts[0])
            val expected = dec.decode(parts[1])
            val actual = pbkdf2(pin.toCharArray(), salt, 120_000, 256)
            MessageDigest.isEqual(expected, actual)
        } catch (_: Exception) {
            false
        }
    }

    /**
     * Password-encrypted backup envelope (AES-256-GCM, PBKDF2-SHA256 150k).
     * JSON: {format, version, salt, iv, ciphertext} — all base64.
     */
    fun encryptBackup(plainJson: String, password: String): String {
        require(password.length >= 6) { "Backup password must be at least 6 characters" }
        val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
        val key = SecretKeySpec(pbkdf2(password.toCharArray(), salt, 150_000, 256), "AES")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val enc = Base64.getEncoder()
        return JSONObject()
            .put("format", "paynex-owner-backup")
            .put("version", 1)
            .put("kdf", "PBKDF2WithHmacSHA256")
            .put("iterations", 150_000)
            .put("salt", enc.encodeToString(salt))
            .put("iv", enc.encodeToString(cipher.iv))
            .put("ciphertext", enc.encodeToString(cipher.doFinal(plainJson.toByteArray(Charsets.UTF_8))))
            .toString(2)
    }

    fun decryptBackup(envelopeJson: String, password: String): String {
        val obj = JSONObject(envelopeJson)
        require(obj.optString("format") == "paynex-owner-backup") { "Not a PAYNEX backup file" }
        val dec = Base64.getDecoder()
        val salt = dec.decode(obj.getString("salt"))
        val iv = dec.decode(obj.getString("iv"))
        val iterations = obj.optInt("iterations", 150_000)
        val key = SecretKeySpec(pbkdf2(password.toCharArray(), salt, iterations, 256), "AES")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        return String(cipher.doFinal(dec.decode(obj.getString("ciphertext"))), Charsets.UTF_8)
    }

    // ---------- Developer snippets ----------

    fun embedSnippets(baseUrl: String, appId: String): List<Pair<String, String>> {
        val base = baseUrl.trimEnd('/')
        val app = appId.ifBlank { "YOUR_GATEWAY_APP_ID" }
        return listOf(
            "HTML checkout button" to """
                <button id="paynex-pay">Pay with UPI</button>
                <script>
                  document.getElementById('paynex-pay').onclick = async () => {
                    const res = await fetch('$base/api/v1/gateway/checkout', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'X-Paynex-App': '$app' },
                      body: JSON.stringify({ amount_minor: 50000, note: 'Order payment' })
                    });
                    const data = await res.json();
                    if (data.checkout_url) location.href = data.checkout_url;
                  };
                </script>
            """.trimIndent(),
            "JavaScript (server, secret key)" to """
                // Server-side only. Never put the secret key in browser code.
                const res = await fetch('$base/api/v1/gateway/orders', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + process.env.PAYNEX_SECRET_KEY,
                    'Idempotency-Key': crypto.randomUUID()
                  },
                  body: JSON.stringify({ amount_minor: 50000, note: 'Order payment' })
                });
                const order = await res.json();
            """.trimIndent(),
            "Webhook verify (Node)" to """
                const crypto = require('crypto');
                function verify(rawBody, signature, secret) {
                  const expected = crypto.createHmac('sha256', secret)
                    .update(rawBody).digest('hex');
                  return crypto.timingSafeEqual(
                    Buffer.from(expected), Buffer.from(signature || ''));
                }
                // Header: X-Paynex-Signature. Bank verified stays false until
                // the owner confirms; treat observed_paid as review-only.
            """.trimIndent(),
            "React component" to """
                export function PaynexButton({ amountMinor }) {
                  async function pay() {
                    const res = await fetch('$base/api/v1/gateway/checkout', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'X-Paynex-App': '$app' },
                      body: JSON.stringify({ amount_minor: amountMinor })
                    });
                    const data = await res.json();
                    if (data.checkout_url) window.location.href = data.checkout_url;
                  }
                  return <button onClick={pay}>Pay with UPI</button>;
                }
            """.trimIndent()
        )
    }
}

data class ParserRule(
    val id: String,
    val name: String,
    val appPackage: String,
    val amountRegex: String,
    val utrRegex: String,
    val enabled: Boolean
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id).put("name", name).put("app_package", appPackage)
        .put("amount_regex", amountRegex).put("utr_regex", utrRegex).put("enabled", enabled)

    companion object {
        fun fromJson(o: JSONObject): ParserRule = ParserRule(
            id = OwnerCore.cleanNullableString(o.optString("id", "")),
            name = OwnerCore.cleanNullableString(o.optString("name", "")),
            appPackage = OwnerCore.cleanNullableString(o.optString("app_package", "")),
            amountRegex = OwnerCore.cleanNullableString(o.optString("amount_regex", "")),
            utrRegex = OwnerCore.cleanNullableString(o.optString("utr_regex", "")),
            enabled = o.optBoolean("enabled", true)
        )
    }
}
