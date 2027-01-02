package com.paynex.owner

import java.net.URI
import java.net.URLEncoder
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Locale

enum class SessionState { NONE, ACTIVE, EXPIRED }

/**
 * Pure owner-app logic: money formatting, UPI intent construction, input validation,
 * pinned host verification, and error mapping. Free of Android UI for JVM unit tests.
 */
object OwnerCore {
    const val DEFAULT_STAGING_BASE = "https://paynex-api-v2-staging.sbn50088.workers.dev"
    const val DEFAULT_UPI_ID = "kr69@ptyes"
    const val DEFAULT_PAYEE_NAME = "prasanta kr das"

    val PINNED_HOSTS = setOf(
        "paynex-api-v2-staging.sbn50088.workers.dev"
    )

    private val AMOUNT = Regex("^\\d{1,9}(\\.\\d{1,2})?$")
    private val UPI_ID = Regex("^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$")

    const val MIN_LINK_MINOR = 100L
    const val MAX_LINK_MINOR = 100_000_000L

    fun formatMinor(minor: Long): String {
        val abs = kotlin.math.abs(minor)
        val sign = if (minor < 0) "-" else ""
        return sign + "₹" + String.format(Locale.US, "%.2f", abs / 100.0)
    }

    fun parseAmountToMinor(input: String): Long? {
        val raw = input.trim()
        if (!AMOUNT.matches(raw)) return null
        val parts = raw.split('.')
        val rupees = parts[0].toLongOrNull() ?: return null
        val paise = if (parts.size == 2) parts[1].padEnd(2, '0').toLongOrNull() ?: return null else 0L
        val minor = rupees * 100L + paise
        return if (minor <= 0L) null else minor
    }

    fun isValidUpiId(value: String): Boolean = UPI_ID.matches(value.trim())

    fun orderAmountError(minor: Long?): String? = when {
        minor == null -> "Enter a valid amount (up to 2 decimals)"
        minor < MIN_LINK_MINOR -> "Minimum amount is ₹1.00"
        minor > MAX_LINK_MINOR -> "Maximum amount is ₹10,00,000.00"
        else -> null
    }

    fun validateHttpsBase(value: String): String? {
        val trimmed = value.trim()
        if (!trimmed.startsWith("https://", ignoreCase = true)) return "HTTPS Worker URL required"
        val host = try { URI(trimmed).host?.lowercase(Locale.US) } catch (_: Exception) { null }
        if (host.isNullOrBlank()) return "Enter a valid Worker URL"
        if (host !in PINNED_HOSTS) return "Host must be a pinned PAYNEX Worker domain"
        return null
    }

    fun buildUpiIntent(
        upiId: String,
        payeeName: String,
        amountMinor: Long,
        reference: String,
        note: String? = null
    ): String {
        require(isValidUpiId(upiId)) { "Invalid UPI ID" }
        require(amountMinor > 0) { "Amount must be positive" }
        val enc = { s: String -> URLEncoder.encode(s, "UTF-8").replace("+", "%20") }
        val am = String.format(Locale.US, "%.2f", amountMinor / 100.0)
        // pa verbatim with literal "@" (never %40): naive payer-app
        // parsers split pa on "@" and fail on the encoded form. The
        // VPA is regex-validated above, so it needs no encoding.
        // pn stays %20-encoded (never "+").
        val sb = StringBuilder("upi://pay?pa=").append(upiId.trim())
            .append("&pn=").append(enc(payeeName.trim()))
            .append("&am=").append(am)
            .append("&cu=INR")
            .append("&tr=").append(enc(reference.trim()))
        if (!note.isNullOrBlank()) {
            sb.append("&tn=").append(enc(note.trim().take(80)))
        }
        return sb.toString()
    }

    /**
     * "Open UPI App" intents are SECONDARY and may be blocked: NPCI
     * has disallowed P2P intent transactions to personal VPAs since
     * 1 Apr 2024, so Paytm (UPI Risk Policy) and other apps can block
     * them and no intent is guaranteed in any app. QR scan is the
     * device-proven primary path. NO tr/tn, ever. Device evidence
     * (2027-01-02): Paytm rejected the full intent under UPI Risk
     * Policy and FamX declined the simple intent ("security: sending
     * money from FamX account not permitted") while QR scan paid and
     * auto-confirmed. Those are the payer app/bank's own security,
     * wallet-account and self-payment rules — PAYNEX cannot override
     * them and no variant is guaranteed. Evidence points at pn as a
     * risk trigger (Paytm risk policy + FamX decline with pn present;
     * QR scan paid), so the ladder is:
     *  - no_name (first variant): pa/am/cu. The app
     *    resolves the registered name from the VPA itself; a pn that
     *    differs from the bank-registered name can trip risk engines.
     *  - universal: pa/pn/am/cu, am 2-decimal, pa verbatim "@", pn %20.
     *  - minimal:   pa/am only.
     */
    data class UpiOpenVariant(val id: String, val label: String, val hint: String, val intent: String)

    fun buildUpiOpenVariant(upiId: String, payeeName: String, amountMinor: Long, variant: String): String {
        require(isValidUpiId(upiId)) { "Invalid UPI ID" }
        require(amountMinor > 0) { "Amount must be positive" }
        require(variant in setOf("universal", "no_name", "minimal")) { "Unknown UPI open variant" }
        val enc = { value: String -> URLEncoder.encode(value, "UTF-8").replace("+", "%20") }
        val am = String.format(Locale.US, "%.2f", amountMinor / 100.0)
        // pa verbatim "@" (never %40), pn %20 — see buildUpiIntent.
        val sb = StringBuilder("upi://pay?pa=").append(upiId.trim())
        if (variant == "universal") sb.append("&pn=").append(enc(payeeName.trim()))
        sb.append("&am=").append(am)
        if (variant != "minimal") sb.append("&cu=INR")
        return sb.toString()
    }

    /** Variant ids best-first; the first entry is the default. */
    val UPI_OPEN_VARIANT_IDS = listOf("no_name", "universal", "minimal")

    fun buildUpiOpenVariants(upiId: String, payeeName: String, amountMinor: Long): List<UpiOpenVariant> =
        UPI_OPEN_VARIANT_IDS.map { id ->
            val (label, hint) = upiVariantLabelHint(id)
            UpiOpenVariant(id, label, hint, buildUpiOpenVariant(upiId, payeeName, amountMinor, id))
        }

    fun upiVariantLabelHint(id: String): Pair<String, String> = when (id) {
        "no_name" -> "Without payee name" to
            "May be blocked by your app — it shows the name registered to the UPI ID"
        "universal" -> "With payee name" to "Standard request including the payee name"
        else -> "Simplest request" to "Only UPI ID and exact amount"
    }

    /** Default Open-UPI-App intent: no_name pa/am/cu only, no tr/tn. */
    fun buildSimpleUpiIntent(upiId: String, payeeName: String, amountMinor: Long): String =
        buildUpiOpenVariant(upiId, payeeName, amountMinor, UPI_OPEN_VARIANT_IDS.first())

    /**
     * Strip a full QR intent down to an Open-UPI-App variant, rebuilding
     * it in canonical order/encoding (pa verbatim "@", pn %20, am
     * 2-decimal). Legacy %40 pa input is accepted and normalised.
     * Unusable input is returned unchanged.
     */
    fun simplifyUpiIntent(intent: String, variant: String = "no_name"): String {
        val query = intent.substringAfter('?', "")
        if (!intent.startsWith("upi://pay?") || query.isBlank()) return intent
        val params = query.split('&').mapNotNull { part ->
            val k = part.substringBefore('=', "")
            val v = part.substringAfter('=', "")
            if (k.isBlank() || v.isBlank()) null else k to v
        }.toMap()
        val pa = params["pa"]?.replace("%40", "@", ignoreCase = true) ?: return intent
        val amMinor = params["am"]?.let { parseAmountToMinor(it) } ?: return intent
        val pn = params["pn"]?.replace("%20", " ")?.replace("+", " ") ?: ""
        if (!isValidUpiId(pa)) return intent
        if (variant == "universal" && pn.isBlank()) return intent
        return runCatching { buildUpiOpenVariant(pa, pn, amMinor, variant) }.getOrElse { intent }
    }

    fun upiOpenVariantsFromIntent(intent: String): List<UpiOpenVariant> =
        UPI_OPEN_VARIANT_IDS.map { id ->
            val (label, hint) = upiVariantLabelHint(id)
            UpiOpenVariant(id, label, hint, simplifyUpiIntent(intent, id))
        }

    /** Honest label/copy for the secondary Open-UPI-App path. */
    const val UPI_INTENT_MAY_BE_BLOCKED_LABEL = "Open UPI App (may be blocked)"

    const val UPI_INTENT_NOTICE =
        "Open UPI App may be blocked: since 1 April 2024 NPCI does not allow " +
            "app-to-app (intent) payments to a personal UPI ID, so Paytm and other " +
            "apps can decline it under their UPI Risk Policy. It is not guaranteed " +
            "to work in any app, and PAYNEX cannot override your app or bank. " +
            "Scanning the QR code is the reliable way to pay."

    /** Indian mobile number embedded in a VPA local part, else null. */
    fun mobileFromUpiId(upiId: String): String? {
        val local = upiId.trim().substringBefore('@')
        return if (Regex("^[6-9]\\d{9}$").matches(local)) local else null
    }

    /**
     * Pay-to-mobile-number guidance. Shows the number only when the
     * VPA itself is a mobile number; otherwise generic — PAYNEX does
     * not invent or expose a number it was not given.
     */
    fun mobilePaymentGuidance(upiId: String, payeeName: String, amountMinor: Long): String {
        val amount = String.format(Locale.US, "%.2f", amountMinor / 100.0)
        val verify = if (payeeName.isNotBlank()) {
            " and check the name shows ${payeeName.trim()}"
        } else {
            " and check the payee name"
        }
        val mobile = mobileFromUpiId(upiId)
        return if (mobile != null) {
            "Or pay to mobile number $mobile: in your UPI app choose " +
                "\u201cPay to mobile number\u201d / \u201cPay to contact\u201d, enter $mobile$verify, " +
                "then pay exactly \u20B9$amount."
        } else {
            "Or pay to the owner's UPI-registered mobile number: in your UPI app " +
                "choose \u201cPay to mobile number\u201d / \u201cPay to contact\u201d, enter the owner's " +
                "number$verify, then pay exactly \u20B9$amount."
        }
    }

    /**
     * Short status-pill label. The full honest label
     * ("Auto-confirmed • Notification matched") lives in the banner /
     * order detail; the pill must never truncate into a wrong claim
     * (device bug: Collect pill read "Confirmed by own…" on an
     * auto-confirmed order).
     */
    fun statusPillLabel(status: String, autoConfirmed: Boolean): String = when (status.lowercase()) {
        "confirmed" -> if (autoConfirmed) "Auto-confirmed" else "Confirmed by owner"
        "observed_paid" -> "Observed paid"
        "pending" -> "Pending"
        "rejected" -> "Rejected"
        "expired" -> "Expired"
        "cancelled" -> "Cancelled"
        else -> status
    }

    fun statusFullLabel(status: String, autoConfirmed: Boolean): String = when {
        status.lowercase() == "confirmed" && autoConfirmed ->
            "Auto-confirmed \u2022 Notification matched"
        status.lowercase() == "confirmed" -> "Confirmed by owner"
        else -> statusPillLabel(status, autoConfirmed)
    }

    /**
     * Word-wrap [text] so every line measures <= [maxWidth] with
     * [measure]. Long unbroken tokens (references, UPI IDs) are
     * hard-split instead of running off the right edge — the receipt
     * image bug where text was cut off. Pure: JVM-testable.
     */
    fun wrapTextByWidth(text: String, maxWidth: Float, measure: (String) -> Float): List<String> {
        if (text.isEmpty()) return listOf("")
        if (maxWidth <= 0f) return listOf(text)
        val lines = mutableListOf<String>()
        var current = ""
        fun hardSplit(word: String): String {
            var rest = word
            while (measure(rest) > maxWidth && rest.length > 1) {
                var cut = rest.length - 1
                while (cut > 1 && measure(rest.substring(0, cut)) > maxWidth) cut--
                lines.add(rest.substring(0, cut))
                rest = rest.substring(cut)
            }
            return rest
        }
        for (word in text.split(" ")) {
            if (word.isEmpty()) continue
            val candidate = if (current.isEmpty()) word else "$current $word"
            when {
                measure(candidate) <= maxWidth -> current = candidate
                current.isEmpty() -> current = hardSplit(word)
                else -> {
                    lines.add(current)
                    current = if (measure(word) <= maxWidth) word else hardSplit(word)
                }
            }
        }
        if (current.isNotEmpty() || lines.isEmpty()) lines.add(current)
        return lines
    }

    /**
     * org.json's optString returns the literal text "null" for a JSON null
     * (instead of the fallback), which used to leak into the UI as an order
     * note/label reading "null". Every server string shown to the owner goes
     * through here: null / blank / literal "null" all become "".
     */
    fun cleanNullableString(value: String?): String {
        val trimmed = value?.trim().orEmpty()
        return if (trimmed.equals("null", ignoreCase = true)) "" else trimmed
    }

    private val IST_ZONE: ZoneId = ZoneId.of("Asia/Kolkata")
    private val IST_FORMAT: DateTimeFormatter =
        DateTimeFormatter.ofPattern("dd MMM, hh:mm a 'IST'", Locale.US)
    private val IST_DATE_FORMAT: DateTimeFormatter =
        DateTimeFormatter.ofPattern("dd MMM yyyy", Locale.US)

    // Server timestamps without an offset are UTC (SQLite CURRENT_TIMESTAMP
    // style "yyyy-MM-dd HH:mm:ss"); ISO strings may carry Z or an offset.
    private val UTC_LOCAL_FORMATS = listOf(
        "yyyy-MM-dd HH:mm:ss.SSS",
        "yyyy-MM-dd HH:mm:ss",
        "yyyy-MM-dd HH:mm",
        "yyyy-MM-dd'T'HH:mm:ss.SSS",
        "yyyy-MM-dd'T'HH:mm:ss",
        "yyyy-MM-dd'T'HH:mm"
    ).map { DateTimeFormatter.ofPattern(it, Locale.US) }

    /**
     * Display a server UTC/ISO timestamp in IST, e.g. "02 Jan, 12:15 AM IST".
     * Blank / JSON-null input becomes ""; an unrecognised value is returned
     * cleaned but unchanged rather than hidden, so bad data stays visible.
     */
    fun formatIst(raw: String?): String {
        val value = cleanNullableString(raw)
        if (value.isEmpty()) return ""
        val instant: Instant? = try {
            OffsetDateTime.parse(value).toInstant()
        } catch (_: Exception) {
            try {
                Instant.parse(value)
            } catch (_: Exception) {
                // Trim sub-millisecond fractions (e.g. SQLite microseconds)
                // so the fixed patterns above can still parse the value.
                val localValue = value.replace(Regex("\\.(\\d{3})\\d+"), ".$1")
                UTC_LOCAL_FORMATS.firstNotNullOfOrNull { formatter ->
                    try {
                        LocalDateTime.parse(localValue, formatter).toInstant(ZoneOffset.UTC)
                    } catch (_: Exception) {
                        null
                    }
                }
            }
        }
        if (instant != null) return IST_FORMAT.format(instant.atZone(IST_ZONE))
        return try {
            IST_DATE_FORMAT.format(LocalDate.parse(value))
        } catch (_: Exception) {
            value
        }
    }

    fun friendlyApiError(statusCode: Int, code: String?, rawMessage: String): String = when (code) {
        "not_owner" -> "This Google account is not on the owner allowlist."
        "owner_only" -> "Owner session required. Merchant API keys are not allowed."
        "duplicate_utr" -> "Duplicate UTR detected. This UTR is already used on another order."
        "refresh_token_reused" -> "Session security alert: please sign in again."
        "collection_not_confirmed" -> "Confirm your UPI setup before creating orders."
        "idempotency_key_required" -> "Request safety key missing; please retry."
        "attestation_required" -> "Check the attestation box after verifying your bank/UPI app."
        "azp_mismatch", "aud_mismatch", "invalid_audience" -> "Google sign-in rejected: app client mismatch ($code). Please report this code."
        "nonce_mismatch", "nonce_consumed_or_expired" -> "Google sign-in challenge expired. Please try again."
        "token_expired" -> "Google token expired. Please try again."
        else -> if (statusCode == 401 && code.isNullOrBlank()) "Session expired. Please sign in again."
        else if (statusCode == 401) "Sign-in rejected ($code). $rawMessage"
        else rawMessage.ifBlank { "Request failed ($statusCode)" }
    }
}
