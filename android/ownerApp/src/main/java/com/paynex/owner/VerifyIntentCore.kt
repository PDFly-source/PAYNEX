package com.paynex.owner

import java.net.URLEncoder
import java.time.LocalDateTime
import java.time.ZoneOffset

/**
 * Screenshot/UTR verification + Merchant Intent Mode — pure logic
 * (no Android imports, unit-tested). Mirrors worker/src/verify-intent.js
 * and worker/src/providers/upi-intent.js so device and server extract
 * and match identically.
 *
 * Honesty: OCR fields are evidence claims, never proof of payment.
 * Auto-confirm label is exactly "Auto-confirmed • Screenshot/UTR
 * matched" with bank_verified=false; a fake screenshot/invented UTR
 * can confirm an unpaid order, which is why the risk note is shown
 * wherever the toggle lives. Merchant intent cannot override NPCI's
 * personal-VPA intent block — a real merchant/business VPA is the
 * no-block route.
 */
object VerifyIntentCore {
    const val SCREENSHOT_UTR_LABEL = "Auto-confirmed • Screenshot/UTR matched"
    const val SCREENSHOT_UTR_RISK_NOTE =
        "Screenshot/UTR auto-confirm is ON: exact amount + unique 12-digit UTR + " +
            "payee match confirms automatically. A fake/edited screenshot or an " +
            "invented UTR from anyone with the checkout link can confirm an order " +
            "you were not paid for. Bank verified stays No — this is not bank " +
            "verification. Turn it OFF to send every screenshot/UTR to review."
    const val MERCHANT_INTENT_NOTICE =
        "Personal UPI intent cannot be unblocked: NPCI does not allow app-to-app " +
            "payments to a personal UPI ID (since 1 Apr 2024) and PAYNEX cannot " +
            "override payer apps/banks. Merchant Intent Mode is the real route: " +
            "your verified merchant/business VPA with merchant parameters. " +
            "PAYNEX charges no PSP fee and never holds funds."

    val MERCHANT_SETUP_GUIDE: List<Pair<String, String>> = listOf(
        "1. Get a free merchant/business UPI account" to
            "Install Paytm Business, PhonePe Business or Google Pay for Business " +
                "(free), register your shop/business and complete the provider's " +
                "KYC. PAYNEX cannot create it for you and never asks its password.",
        "2. Find merchant VPA, MCC and orgid" to
            "In the business app open your QR / UPI ID section. Merchant VPA looks " +
                "like yourshop@paytm or yourshop@ybl. MCC is the 4-digit category " +
                "code and orgid the PSP organisation id — both are inside your " +
                "merchant QR (scan it with any QR reader and read mc= / orgid=), " +
                "or ask provider support.",
        "3. Enter + attest in PAYNEX" to
            "Paste merchant VPA, registered merchant name, MCC and orgid, tick " +
                "that it is your verified business account, then enable. PAYNEX " +
                "cannot verify the VPA with NPCI — your attestation is recorded.",
        "4. Test intent with ₹1" to
            "Tap Test intent, pay ₹1 from a DIFFERENT UPI account/app, check it " +
                "lands in the merchant account, then mark the result. Self-payment " +
                "is blocked by UPI apps and proves nothing.",
        "5. Collect" to
            "Checkout and Collect then use the merchant VPA with merchant intent " +
                "parameters (pa/pn/mc/tr/tn/am/cu/mode/orgid): Open UPI App becomes " +
                "primary, QR is fallback. Turn OFF any time for personal QR-first. " +
                "Provider terms/fees, if any, are between you and the provider."
    )

    data class OcrFields(
        val utr: String? = null,
        val amountMinor: Long? = null,
        val payeeVpa: String? = null,
        val payeeName: String? = null,
        val paidAtIso: String? = null,
        val success: Boolean = false,
        val failed: Boolean = false
    )

    fun normalizeUtr(raw: String?): String =
        (raw ?: "").replace(Regex("[\\s-]"), "").uppercase().take(30)

    fun isValidUtr12(raw: String?): Boolean =
        Regex("^\\d{12}$").matches(normalizeUtr(raw))

    /** Extract UTR/amount/payee/time from ML Kit OCR text. Conservative. */
    fun extractOcrFields(rawText: String?): OcrFields {
        val text = (rawText ?: "").take(20000)
        val flat = text.replace(Regex("\\s+"), " ")
        if (flat.isBlank()) return OcrFields()
        val failed = Regex(
            "\\b(payment failed|transaction failed|declined|unsuccessful|payment unsuccessful)\\b",
            RegexOption.IGNORE_CASE
        ).containsMatchIn(flat)
        val success = Regex(
            "\\b(payment successful|paid successfully|transaction successful|payment completed|successfully paid|payment done)\\b",
            RegexOption.IGNORE_CASE
        ).containsMatchIn(flat)

        var utr: String? = null
        val labelled = Regex(
            "(?:UTR|UPI\\s*(?:Ref(?:erence)?|Txn|Transaction)(?:\\s*(?:No|ID|Id))?|Reference\\s*(?:No|ID)?|Transaction\\s*ID)\\s*[:#-]?\\s*(\\d[\\d\\s-]{10,16}\\d)",
            RegexOption.IGNORE_CASE
        ).find(flat)
        if (labelled != null) {
            val candidate = normalizeUtr(labelled.groupValues[1])
            if (isValidUtr12(candidate)) utr = candidate
        }
        if (utr == null) {
            val runs = Regex("(?<!\\d)\\d{12}(?!\\d)").findAll(flat).map { it.value }.toList()
            utr = runs.firstOrNull { !Regex("^(19|20)\\d{2}(0[1-9]|1[0-2])").containsMatchIn(it) }
                ?: runs.firstOrNull()
        }

        var amountMinor: Long? = null
        val amounts = Regex("(?:₹|Rs\\.?|INR)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)", RegexOption.IGNORE_CASE)
            .findAll(flat)
            .mapNotNull { m ->
                val minor = m.groupValues[1].replace(",", "").toDoubleOrNull()
                    ?.takeIf { it > 0 }?.let { Math.round(it * 100) }
                minor?.let { it to m.range.first }
            }.toList()
        if (amounts.isNotEmpty()) {
            val paidIdx = Regex("\\b(paid|amount|total)\\b", RegexOption.IGNORE_CASE)
                .find(flat)?.range?.first ?: -1
            amountMinor = (if (paidIdx >= 0) amounts.firstOrNull { it.second >= paidIdx }
                ?: amounts.first() else amounts.first()).first
        }

        val vpas = Regex("[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9.-]{1,63}")
            .findAll(flat).map { it.value }
            .filter { v -> !Regex("\\.(com|in|org|net)$", RegexOption.IGNORE_CASE)
                .containsMatchIn(v.substringAfter("@")) }
            .toList()
        var payeeVpa: String? = null
        if (vpas.isNotEmpty()) {
            val toMatch = Regex(
                "\\b(?:paid to|to|payee)\\s*:?\\s*([A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9.-]{1,63})",
                RegexOption.IGNORE_CASE
            ).find(flat)
            payeeVpa = (toMatch?.groupValues?.get(1) ?: vpas.first()).lowercase()
        }

        var payeeName: String? = null
        val nameMatch = Regex(
            "(?:paid to|payee|to)\\s*:?\\s+([A-Za-z][A-Za-z .&'-]{1,48}?)(?=\\s*(?:\\n|@|₹|Rs\\.?|UTR|UPI|Ref|on\\s+\\d|at\\s+\\d|$))",
            RegexOption.IGNORE_CASE
        ).find(text)
        if (nameMatch != null) {
            val name = nameMatch.groupValues[1].replace(Regex("\\s+"), " ").trim()
                .replace(Regex("\\b(successful|successfully|payment|paid)$", RegexOption.IGNORE_CASE), "")
                .trim()
            if (name.length >= 2 && !Regex("^(your|the|a|an)$", RegexOption.IGNORE_CASE).matches(name)) {
                payeeName = name
            }
        }

        var paidAtIso: String? = null
        val dt = Regex(
            "(\\d{1,2})[\\s/-](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\\s/-](\\d{4})(?:\\s*(?:at|,)?\\s*(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?)?",
            RegexOption.IGNORE_CASE
        ).find(flat) ?: Regex(
            "(\\d{1,2})/(\\d{1,2})/(\\d{4})(?:\\s*(?:at|,)?\\s*(\\d{1,2}):(\\d{2})(?::(\\d{2}))?\\s*(am|pm)?)?"
        ).find(flat)
        if (dt != null) {
            val months = mapOf(
                "jan" to 1, "feb" to 2, "mar" to 3, "apr" to 4, "may" to 5, "jun" to 6,
                "jul" to 7, "aug" to 8, "sep" to 9, "oct" to 10, "nov" to 11, "dec" to 12
            )
            val g = dt.groupValues
            val day = g[1].toIntOrNull() ?: 0
            val month = if (g[2].firstOrNull()?.isLetter() == true) {
                months[g[2].take(3).lowercase()] ?: 0
            } else g[2].toIntOrNull() ?: 0
            val year = g[3].toIntOrNull() ?: 0
            var hour = g.getOrNull(4)?.toIntOrNull() ?: 0
            val minute = g.getOrNull(5)?.toIntOrNull() ?: 0
            val second = g.getOrNull(6)?.toIntOrNull() ?: 0
            val ampm = g.getOrNull(7)?.lowercase().orEmpty()
            if (ampm == "pm" && hour < 12) hour += 12
            if (ampm == "am" && hour == 12) hour = 0
            if (month in 1..12 && day in 1..31 && hour in 0..23 && minute in 0..59) {
                // Screenshot times are IST wall-clock; emit UTC ISO.
                val ist = LocalDateTime.of(year, month, day, hour, minute, second)
                paidAtIso = ist.toInstant(ZoneOffset.ofHoursMinutes(5, 30)).toString()
            }
        }
        return OcrFields(utr, amountMinor, payeeVpa, payeeName, paidAtIso, success, failed)
    }

    private fun normalizeName(name: String?): String =
        (name ?: "").lowercase().replace(Regex("[^a-z0-9 ]"), " ")
            .replace(Regex("\\s+"), " ").trim()

    /** true = match, false = present but different, null = no evidence. */
    fun payeeMatches(
        orderVpa: String?, orderName: String?,
        payeeVpa: String?, payeeName: String?
    ): Boolean? {
        val ov = (orderVpa ?: "").trim().lowercase()
        val cv = (payeeVpa ?: "").trim().lowercase()
        if (cv.isNotBlank() && ov.isNotBlank()) return cv == ov
        val on = normalizeName(orderName)
        val cn = normalizeName(payeeName)
        if (cn.isNotBlank() && on.isNotBlank()) {
            if (cn == on) return true
            val a = on.split(" ").filter { it.length > 1 }.toSet()
            val b = cn.split(" ").filter { it.length > 1 }.toSet()
            if (a.isEmpty() || b.isEmpty()) return cn == on
            val (small, big) = if (a.size <= b.size) a to b else b to a
            return small.all { it in big }
        }
        if (cv.isNotBlank() || cn.isNotBlank()) return false
        return null
    }

    private fun enc(value: String): String =
        URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    /**
     * NPCI merchant intent: pa/pn/mc/tr/tn/am/cu/mode=02[/orgid].
     * pa verbatim with literal @ (naive payer parsers split on @).
     */
    fun buildMerchantUpiIntent(
        upiId: String, payeeName: String, amountMinor: Long,
        reference: String, mcc: String, orgid: String? = null,
        note: String? = null
    ): String {
        require(Regex("^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$").matches(upiId.trim())) {
            "A valid merchant UPI ID is required"
        }
        require(payeeName.isNotBlank()) { "A valid merchant name is required" }
        require(amountMinor in 1..100_000_000L) { "Amount must be positive paise" }
        require(Regex("^[A-Za-z0-9_-]{8,80}$").matches(reference.trim())) {
            "A valid transaction reference is required"
        }
        require(Regex("^\\d{4}$").matches(mcc.trim())) {
            "A valid 4-digit merchant category code (MCC) is required"
        }
        val org = orgid?.trim()?.ifBlank { null }
        require(org == null || Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$").matches(org)) {
            "Invalid merchant orgid"
        }
        val am = String.format(java.util.Locale.US, "%.2f", amountMinor / 100.0)
        val tn = note?.trim()?.take(80)?.ifBlank { null } ?: "PAYNEX ${reference.trim()}"
        val pairs = mutableListOf(
            "pa" to upiId.trim(), "pn" to payeeName.trim(), "mc" to mcc.trim(),
            "tr" to reference.trim(), "tn" to tn, "am" to am, "cu" to "INR",
            "mode" to "02"
        )
        if (org != null) pairs.add("orgid" to org)
        return "upi://pay?" + pairs.joinToString("&") { (k, v) ->
            k + "=" + if (k == "pa") enc(v).replace("%40", "@") else enc(v)
        }
    }

    fun isMerchantIntent(intent: String?): Boolean =
        Regex("[?&]mc=\\d{4}(&|$)").containsMatchIn(intent ?: "")
}
