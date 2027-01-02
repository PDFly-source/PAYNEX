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
    /** Owner priority: 1 notification instant, 2 UTR only if it fails,
     * 3 screenshot OCR only if UTR has a problem. Any one confirms
     * exactly once; later proofs never double-ledger/webhook. */
    val VERIFICATION_PRIORITY: List<Pair<String, String>> = listOf(
        "1. Notification (instant)" to
            "Trusted UPI/bank credit notification auto-confirms first — no UTR needed, no waiting.",
        "2. UTR ID (only if notification fails)" to
            "Paste the 12-digit UTR + exact amount only when the notification did not confirm.",
        "3. Screenshot (only if UTR has a problem)" to
            "Upload the screenshot last; OCR must read UTR + exact amount + payee + success."
    )
    const val VERIFICATION_PRIORITY_NOTE =
        "Verification priority: 1) Notification first — instant auto-confirm, no waiting " +
            "for UTR. 2) UTR ID second — only if the notification fails. 3) Screenshot " +
            "third — only if the UTR has a problem. Any one proof confirms exactly once. " +
            "Bank verified: No."
    const val VERIFICATION_WAITING_COPY =
        "Waiting for payment confirmation — 1) notification first (instant), " +
            "2) UTR ID if the notification fails, 3) screenshot if the UTR has a problem."
    const val SCREENSHOT_UTR_RISK_NOTE =
        "Priority: notification first (instant), UTR second only if notification fails, " +
            "screenshot third only if UTR has a problem. UTR/screenshot auto-confirm is ON: " +
            "exact amount + unique 12-digit UTR (screenshot also OCR payee + success) " +
            "confirms automatically. A fake/edited screenshot or invented UTR can confirm " +
            "an unpaid order — duplicate UTR/screenshot, replay, mismatch and repeated " +
            "attempts are blocked, rate-limited and sent to suspicious review. Bank " +
            "verified stays No. Turn it OFF to send every UTR/screenshot to review."
    const val MERCHANT_INTENT_NOTICE =
        "No business UPI ID needed: personal QR-first is your system (scan / " +
            "save QR + gallery, copy UPI+amount, pay to mobile, notification + " +
            "screenshot/UTR confirm). App-to-app intent to a personal VPA may be " +
            "blocked (NPCI, since 1 Apr 2024) — the test matrix learns which apps " +
            "accept it. Merchant mode is optional future only. PAYNEX charges no " +
            "PSP fee and never holds funds."

    /**
     * Personal-first system (owner has NO business UPI ID): QR scan /
     * save QR + Scan->gallery, copy UPI+amount, pay-to-mobile, then
     * notification + screenshot/UTR confirm. Merchant mode below is
     * OPTIONAL future only — never required to collect.
     */
    val PERSONAL_FIRST_GUIDE: List<Pair<String, String>> = listOf(
        "1. QR first (works in every UPI app)" to
            "Checkout/Collect QR carries your personal UPI ID + exact amount. " +
                "Customer scans it, or taps Save QR and opens it from their UPI " +
                "app's Scan \u2192 gallery. This is the device-proven route.",
        "2. Copy UPI ID + amount, or pay to mobile number" to
            "One-tap copy of UPI ID and exact amount; or Pay to mobile number " +
                "in their UPI app. Always check your name + exact amount before PIN.",
        "3. Open UPI App (may be blocked) + smart app order" to
            "NPCI disallows app-to-app intent to a personal VPA since 1 Apr 2024, " +
                "so some apps block it. Run the \u20B91 test matrix per installed app; " +
                "PAYNEX puts apps that accepted first and blocked apps last.",
        "4. Automatic confirmation (priority order)" to
            VERIFICATION_PRIORITY_NOTE
    )

    val PROVIDER_LINK_PAYMENT_QUESTION =
        "Ask the provider exactly: \"Is my merchant VPA enabled for UPI intent / " +
            "link payments (app-to-app, mode=04) from my own website/app, not only " +
            "QR scan? What are my MCC and orgid? Do I need a signed intent " +
            "(mode=05) with orgid/sign issued by you per transaction, and how do I " +
            "get that signature? Any charges for intent/link payments?\" " +
            "PAYNEX cannot issue orgid/sign and never invents them."

    val MERCHANT_SETUP_GUIDE: List<Pair<String, String>> = listOf(
        "Optional future: free merchant/business UPI" to
            "Only if you later want it: Paytm Business, PhonePe Business, Google " +
                "Pay for Business or BharatPe (free), register + provider KYC. " +
                "Merchant VPA + MCC are issued by the provider (PSP/acquiring " +
                "bank). Not required — personal QR-first above already collects.",
        "Import merchant QR" to
            "Scan/upload your business QR image (ML Kit barcode, on-device) or " +
                "paste its text: pa/pn/mc/orgid auto-fill and field shapes are " +
                "verified. A QR without mc is personal and is rejected here.",
        "orgid / sign (optional, provider-issued only)" to
            "Copy exactly as issued; never invent. Signed intent = mode 05, " +
                "unsigned merchant intent = mode 04, merchant QR = mode 01 " +
                "(secure QR 02). A static-QR sign may not validate for other " +
                "amounts — leave blank unless the provider confirms reuse.",
        "Ask the provider" to PROVIDER_LINK_PAYMENT_QUESTION,
        "Test + collect" to
            "Run the \u20B91 matrix per app from a different account, then enable. " +
                "Open UPI App sends mode=04; QR carries mode=01. Payer app/bank " +
                "can still decline; QR + copy stay as fallback."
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

    /** NPCI mode: QR 01, secure QR 02, intent 04, secure intent 05. */
    fun merchantUpiMode(channel: String = "intent", sign: String? = null): String {
        val secure = !sign.isNullOrBlank()
        return when (channel) {
            "qr" -> if (secure) "02" else "01"
            "intent" -> if (secure) "05" else "04"
            else -> throw IllegalArgumentException("Channel must be intent or qr")
        }
    }

    /**
     * Merchant payload: pa/pn/mc/tr/tn/am/cu/mode[/orgid][/sign].
     * Intent mode=04 (05 signed); QR mode=01 (02 signed). orgid/sign are
     * OPTIONAL and only copied from the owner's provider — never invented.
     * pa verbatim with literal @ (naive payer parsers split on @).
     */
    fun buildMerchantUpiIntent(
        upiId: String, payeeName: String, amountMinor: Long,
        reference: String, mcc: String, orgid: String? = null,
        note: String? = null, sign: String? = null, channel: String = "intent"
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
        val signature = sign?.trim()?.ifBlank { null }
        require(signature == null ||
            Regex("^[A-Za-z0-9+/=_-]{8,1024}$").matches(signature)) {
            "Invalid merchant sign (paste exactly as provider issued, or leave blank)"
        }
        val am = String.format(java.util.Locale.US, "%.2f", amountMinor / 100.0)
        val tn = note?.trim()?.take(80)?.ifBlank { null } ?: "PAYNEX ${reference.trim()}"
        val pairs = mutableListOf(
            "pa" to upiId.trim(), "pn" to payeeName.trim(), "mc" to mcc.trim(),
            "tr" to reference.trim(), "tn" to tn, "am" to am, "cu" to "INR",
            "mode" to merchantUpiMode(channel, signature)
        )
        if (org != null) pairs.add("orgid" to org)
        if (signature != null) pairs.add("sign" to signature)
        return "upi://pay?" + pairs.joinToString("&") { (k, v) ->
            k + "=" + if (k == "pa") enc(v).replace("%40", "@") else enc(v)
        }
    }

    fun isMerchantIntent(intent: String?): Boolean =
        Regex("[?&]mc=\\d{4}(&|$)").containsMatchIn(intent ?: "")

    data class MerchantQrImport(
        val canAutofill: Boolean,
        val vpa: String? = null, val name: String? = null,
        val mcc: String? = null, val orgid: String? = null,
        val sign: String? = null, val mode: String? = null,
        val modeLabel: String? = null, val providerHint: String? = null,
        val missing: List<String> = emptyList(),
        val warnings: List<String> = emptyList()
    )

    /**
     * Parse + verify a decoded merchant QR payload for auto-fill.
     * Mirrors worker parseMerchantQrPayload. Auto-fill is NOT
     * verification with NPCI/provider; owner checks + attests.
     */
    fun parseMerchantQrPayload(payload: String?): MerchantQrImport {
        val raw = (payload ?: "").trim().take(4096)
        val warnings = mutableListOf<String>()
        val missing = mutableListOf<String>()
        if (!raw.lowercase().startsWith("upi://pay?")) {
            return MerchantQrImport(false,
                warnings = listOf("Not a upi://pay QR payload."))
        }
        val params = raw.substringAfter("?").split("&").mapNotNull { part ->
            val i = part.indexOf('=')
            if (i <= 0) null else part.substring(0, i).lowercase() to
                java.net.URLDecoder.decode(part.substring(i + 1), "UTF-8").trim()
        }.toMap()
        fun get(k: String) = params[k]?.ifBlank { null }
        val vpa = get("pa")?.lowercase()
        val name = get("pn")
        var mcc = get("mc")
        var orgid = get("orgid")
        var sign = get("sign")
        val mode = get("mode")
        val modeLabel = when (mode) {
            "01" -> "QR"; "02" -> "Secure QR"; "04" -> "Intent"
            "05" -> "Secure intent"; null -> null; else -> "Unknown mode"
        }
        val suffix = vpa?.substringAfter("@", "") ?: ""
        val providerHint = when {
            suffix.endsWith("paytm", true) -> "paytm"
            suffix.lowercase() in setOf("ybl", "ibl", "axl") -> "phonepe"
            Regex("^ok[a-z]+$", RegexOption.IGNORE_CASE).matches(suffix) -> "gpay"
            suffix.contains("bharatpe", true) -> "bharatpe"
            else -> null
        }
        if (vpa == null ||
            !Regex("^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$").matches(vpa)) {
            missing.add("merchant_vpa"); warnings.add("QR has no valid pa= merchant VPA.")
        }
        if (name == null) {
            missing.add("merchant_name")
            warnings.add("QR has no pn= merchant name — type the registered name exactly.")
        }
        if (mcc == null || !Regex("^\\d{4}$").matches(mcc)) {
            missing.add("merchant_mcc"); mcc = null
            warnings.add("QR has no valid mc= MCC — this looks like a PERSONAL QR. " +
                "Personal intent is NPCI-blocked and cannot enable merchant mode; " +
                "personal QR-first keeps working without a business UPI ID.")
        }
        if (orgid != null && !Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$").matches(orgid)) {
            warnings.add("orgid= shape not recognised — not auto-filled."); orgid = null
        }
        if (sign != null && !Regex("^[A-Za-z0-9+/=_-]{8,1024}$").matches(sign)) {
            warnings.add("sign= shape not recognised — not auto-filled."); sign = null
        }
        if (sign != null) warnings.add(
            "Signed QR: provider signature may not validate for other " +
                "amounts/references. Leave sign blank unless provider confirms reuse.")
        if (orgid == null) warnings.add("No orgid= in QR (optional, provider-issued only).")
        val canAutofill = vpa != null && mcc != null
        return MerchantQrImport(canAutofill, vpa, name, mcc, orgid, sign,
            mode, modeLabel, providerHint, missing, warnings)
    }

    // ------------------------------------------ Intent test matrix
    data class IntentTestRecord(
        val appPackage: String, val appLabel: String, val status: String,
        val atMillis: Long = 0L, val collectionMode: String = "personal_qr"
    )

    data class IntentAppSummary(
        val appPackage: String, val appLabel: String,
        val success: Int, val blocked: Int, val failed: Int,
        val lastStatus: String?, val score: Int
    )

    /** Learned order: success first, blocked last. Mirrors worker. */
    fun summarizeIntentTests(records: List<IntentTestRecord>): List<IntentAppSummary> {
        val known = listOf(
            "com.google.android.apps.nbu.paisa.user", "com.phonepe.app",
            "net.one97.paytm", "indwin.c3.shareapp", "in.org.npci.upiapp",
            "com.sbi.lotusintouch", "in.jfs.jiofinance", "com.whatsapp",
            "com.dreamplug.androidapp", "com.fampay.in"
        )
        return records.filter { it.status in setOf("success", "blocked", "failed") }
            .groupBy { it.appPackage }
            .map { (pkg, rows) ->
                val success = rows.count { it.status == "success" }
                val blocked = rows.count { it.status == "blocked" }
                val failed = rows.count { it.status == "failed" }
                IntentAppSummary(
                    pkg, rows.maxByOrNull { it.atMillis }?.appLabel ?: pkg,
                    success, blocked, failed,
                    rows.maxByOrNull { it.atMillis }?.status,
                    3 * success - 2 * blocked - failed
                )
            }
            .sortedWith(
                compareByDescending<IntentAppSummary> { it.score }
                    .thenBy { known.indexOf(it.appPackage).let { i -> if (i < 0) 999 else i } }
                    .thenBy { it.appLabel.lowercase() }
            )
    }

    fun recommendedAppOrder(records: List<IntentTestRecord>): List<String> =
        summarizeIntentTests(records).map { it.appPackage }
}
