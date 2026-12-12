package com.paynex.owner

import java.net.URLEncoder
import java.util.Locale

/** Result of checking the local owner session against its time to live. */
enum class SessionState { NONE, ACTIVE, EXPIRED }

/**
 * Pure owner-app logic: money formatting, UPI intent construction, input validation,
 * key masking, session expiry and API error mapping.
 *
 * Everything here is deliberately free of Android and org.json so it can be covered by
 * plain JVM unit tests that run on CI without an emulator or a device. The activity owns
 * all rendering; this object owns the rules.
 */
object OwnerCore {

    /** Owner sessions expire locally after 12 hours, matching the admin session window. */
    const val DEFAULT_SESSION_TTL_MS = 12L * 60L * 60L * 1000L

    private val AMOUNT = Regex("^\\d{1,9}(\\.\\d{1,2})?$")
    private val UPI_ID = Regex("^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$")

    /** 150000 -> "₹1500.00"; zero is shown as an em dash rather than a fake amount. */
    fun formatMinor(minor: Long): String =
        if (minor <= 0L) "—" else "₹" + String.format(Locale.US, "%.2f", minor / 100.0)

    /** "1500.5" -> 150050. Rejects zero, negatives, more than two decimals and junk. */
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

    /**
     * Hosted payment links are validated server-side at 100..100000000 minor units
     * (worker/src/index.js `/api/v1/payment-links`). Checking here turns a raw HTTP 400
     * into a sentence the owner can act on, and keeps the app from promising an amount
     * the backend will reject.
     */
    const val MIN_LINK_MINOR = 100L
    const val MAX_LINK_MINOR = 100_000_000L

    fun linkAmountError(minor: Long?): String? = when {
        minor == null -> "Enter a valid amount, up to two decimals"
        minor < MIN_LINK_MINOR -> "Payment links start at ₹1.00"
        minor > MAX_LINK_MINOR -> "Payment links are capped at ₹10,00,000.00"
        else -> null
    }

    /**
     * Mirrors `GET /api/v1/merchant/upi`. A personal UPI profile is private testing only:
     * public Direct UPI checkout needs an administrator-approved business UPI whose
     * ownership is verified. This text must never suggest otherwise.
     */
    fun collectionEligibilityLine(
        accountType: String,
        ownershipVerified: Boolean,
        publicEligible: Boolean,
    ): String = when {
        publicEligible -> "Public collection eligible: business UPI with verified ownership."
        accountType.equals("business", ignoreCase = true) && !ownershipVerified ->
            "Not eligible for public collection: business UPI ownership is not verified."
        else -> "Not eligible for public collection: personal UPI is private testing only."
    }

    /** Returns null when the Worker URL is acceptable, otherwise the reason to show. */
    fun validateHttpsBase(value: String): String? {
        val trimmed = value.trim()
        if (!trimmed.startsWith("https://", ignoreCase = true)) return "HTTPS Worker URL required"
        val host = trimmed.substringAfter("://").substringBefore("/")
        if (host.isBlank() || host.contains(' ')) return "Enter a valid Worker URL"
        return null
    }

    /** Never render a live key in full. */
    fun maskKey(key: String): String = when {
        key.isBlank() -> "not connected"
        key.length <= 8 -> "••••"
        else -> key.take(4) + "••••" + key.takeLast(4)
    }

    /**
     * Builds the direct UPI intent. This is a payment *request* only: launching it proves
     * nothing about the payment, and no code path may treat it as verification.
     */
    fun upiIntent(pa: String, pn: String, amountMinor: Long, note: String): String? {
        if (!isValidUpiId(pa) || amountMinor <= 0L) return null
        val amount = String.format(Locale.US, "%.2f", amountMinor / 100.0)
        val payee = enc(pn.ifBlank { "PAYNEX" }.take(50))
        return "upi://pay?pa=" + enc(pa.trim()) +
            "&pn=" + payee +
            "&am=" + amount +
            "&cu=INR" +
            "&tn=" + enc(note.take(50))
    }

    /**
     * Builds the Collect request from the value currently entered in the UPI field.
     * Do not substitute a stale saved profile value after the owner edits the field.
     */
    fun collectUpiIntent(
        enteredUpi: String,
        payee: String,
        amountMinor: Long,
        note: String,
    ): String? = upiIntent(enteredUpi.trim(), payee, amountMinor, note)

    fun sessionState(
        lastAuthAtMs: Long,
        nowMs: Long,
        ttlMs: Long = DEFAULT_SESSION_TTL_MS,
    ): SessionState = when {
        lastAuthAtMs <= 0L -> SessionState.NONE
        nowMs - lastAuthAtMs > ttlMs -> SessionState.EXPIRED
        else -> SessionState.ACTIVE
    }

    /** What the sign-in screen can honestly offer, derived from the Worker /api/config body. */
    enum class GoogleAvailability { NOT_DEPLOYED, NO_CLIENT_ID, NO_OWNER_EMAIL, READY }

    fun googleAvailability(
        hasNativeAuth: Boolean,
        clientSource: String,
        enabled: Boolean,
        clientId: String,
    ): GoogleAvailability = when {
        !hasNativeAuth -> GoogleAvailability.NOT_DEPLOYED
        clientId.isBlank() || clientSource == "missing" -> GoogleAvailability.NO_CLIENT_ID
        !enabled -> GoogleAvailability.NO_OWNER_EMAIL
        else -> GoogleAvailability.READY
    }

    fun describeGoogleAvailability(state: GoogleAvailability): String = when (state) {
        GoogleAvailability.NOT_DEPLOYED ->
            "This Worker does not expose native sign-in yet. Use the Admin Key, or release the native auth build."
        GoogleAvailability.NO_CLIENT_ID ->
            "Worker has no Google client ID configured. Owner action: set the native client ID secret."
        GoogleAvailability.NO_OWNER_EMAIL ->
            "Worker has a Google client ID but no ADMIN_EMAIL, so no account can be authorised."
        GoogleAvailability.READY -> "Google sign-in is configured on this Worker."
    }

    /**
     * Sign-in failures must name the real cause. A 404 here is never "wrong key": it means the
     * native auth routes are not on the Worker that answered.
     */
    fun describeSignInError(code: Int, body: String): String {
        val safe = body.take(200).replace(Regex("[\\r\\n]+"), " ").trim()
        return when {
            code == 404 -> "Native sign-in is not available on this Worker (404). The native auth routes are not deployed here yet."
            code == 401 -> "Admin Key not recognised (401). Check the 64-character key."
            code == 403 -> "This account is not authorised for the Owner app (403)."
            code == 429 -> "Too many attempts (429). Wait a minute and try again."
            code in 500..599 -> "PAYNEX is unavailable right now ($code). Try again shortly."
            else -> "Sign-in failed ($code)" + if (safe.isBlank()) "" else ": " + safe
        }
    }

    /** A 401 must never be presented as a generic failure: it means wrong credential scope. */
    fun describeApiError(code: Int, body: String): String {
        val safe = body.take(200).replace(Regex("[\\r\\n]+"), " ").trim()
        return when {
            code == 401 || code == 403 -> "Not authorised for this action ($code). Use the owner session."
            code == 404 -> "Endpoint not available ($code)."
            code in 500..599 -> "PAYNEX is unavailable right now ($code). Try again."
            else -> "PAYNEX API error $code" + if (safe.isBlank()) "" else ": $safe"
        }
    }

    private fun enc(value: String): String =
        URLEncoder.encode(value, "UTF-8").replace("+", "%20")
}
