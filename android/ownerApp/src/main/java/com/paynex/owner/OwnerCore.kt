package com.paynex.owner

import java.net.URI
import java.net.URLEncoder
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
        val sb = StringBuilder("upi://pay?pa=").append(enc(upiId.trim()))
            .append("&pn=").append(enc(payeeName.trim()))
            .append("&am=").append(am)
            .append("&cu=INR")
            .append("&tr=").append(enc(reference.trim()))
        if (!note.isNullOrBlank()) {
            sb.append("&tn=").append(enc(note.trim().take(80)))
        }
        return sb.toString()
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
