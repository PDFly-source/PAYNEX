package com.paynex.owner

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OwnerCoreTest {

    @Test
    fun `money is rendered from exact minor units`() {
        assertEquals("₹1500.00", OwnerCore.formatMinor(150000))
        assertEquals("₹0.07", OwnerCore.formatMinor(7))
        assertEquals("₹5.00", OwnerCore.formatMinor(500))
    }

    @Test
    fun `amounts parse to paise and reject junk`() {
        assertEquals(150050L, OwnerCore.parseAmountToMinor("1500.5"))
        assertEquals(500L, OwnerCore.parseAmountToMinor("5"))
        assertEquals(99L, OwnerCore.parseAmountToMinor("0.99"))
        assertNull(OwnerCore.parseAmountToMinor("0"))
        assertNull(OwnerCore.parseAmountToMinor("-5"))
        assertNull(OwnerCore.parseAmountToMinor("1.234"))
        assertNull(OwnerCore.parseAmountToMinor("abc"))
        assertNull(OwnerCore.parseAmountToMinor(""))
    }

    @Test
    fun `upi ids are validated before any intent is built`() {
        assertTrue(OwnerCore.isValidUpiId("owner@upi"))
        assertFalse(OwnerCore.isValidUpiId("owner"))
        assertFalse(OwnerCore.isValidUpiId("@upi"))
        assertFalse(OwnerCore.isValidUpiId("owner 1@upi"))
    }

    @Test
    fun `worker url must be https and pinned`() {
        assertNull(OwnerCore.validateHttpsBase("https://paynex-api-v2-staging.sbn50088.workers.dev"))
        assertNotNull(OwnerCore.validateHttpsBase("https://paynex-api.sbn50088.workers.dev"))
        assertNotNull(OwnerCore.validateHttpsBase("http://paynex-api-v2-staging.sbn50088.workers.dev"))
        assertNotNull(OwnerCore.validateHttpsBase("https://evil.example.com"))
        assertNotNull(OwnerCore.validateHttpsBase(""))
    }

    @Test
    fun `upi intent uses exact amount, URL-encoded payee name, and order reference`() {
        val intent = OwnerCore.buildUpiIntent("owner@upi", "Example Owner", 500L, "PNX123456", "Coffee")
        assertEquals(
            "upi://pay?pa=owner@upi&pn=Example%20Owner&am=5.00&cu=INR&tr=PNX123456&tn=Coffee",
            intent
        )
    }

    @Test
    fun `open upi app intent defaults to no-name pa am cu only, qr keeps tr tn`() {
        // Default is no_name: pn is a risk trigger (Paytm/FamX evidence).
        // pa is verbatim "@" (never %40), pn is %20.
        val simple = OwnerCore.buildSimpleUpiIntent("kr69@ptyes", "prasanta kr das", 100L)
        assertEquals(
            "upi://pay?pa=kr69@ptyes&am=1.00&cu=INR",
            simple
        )
        assertFalse(simple.contains("pn="))
        assertFalse(simple.contains("tr="))
        assertFalse(simple.contains("tn="))
        val full = OwnerCore.buildUpiIntent(
            "kr69@ptyes", "prasanta kr das", 100L, "PNX263C09F6CD664285A1", "PAYNEX PNX263C09F6CD664285A1"
        )
        assertTrue(full.contains("tr=PNX263C09F6CD664285A1"))
        assertTrue(full.contains("tn="))
        assertEquals(simple, OwnerCore.simplifyUpiIntent(full))
        assertEquals(
            "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR",
            OwnerCore.simplifyUpiIntent(full, "universal")
        )
    }

    @Test
    fun `open upi variants ladder never carries tr tn`() {
        val variants = OwnerCore.buildUpiOpenVariants("kr69@ptyes", "prasanta kr das", 100L)
        assertEquals(listOf("no_name", "universal", "minimal"), variants.map { it.id })
        assertEquals("Without payee name", variants[0].label)
        assertTrue(variants[0].hint.contains("May be blocked"))
        assertEquals("With payee name", variants[1].label)
        assertEquals("upi://pay?pa=kr69@ptyes&am=1.00&cu=INR", variants[0].intent)
        assertEquals(
            "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR",
            variants[1].intent
        )
        assertEquals("upi://pay?pa=kr69@ptyes&am=1.00", variants[2].intent)
        variants.forEach {
            assertFalse(it.intent.contains("tr="))
            assertFalse(it.intent.contains("tn="))
            assertFalse(it.intent.contains("+"))
        }
        val full = OwnerCore.buildUpiIntent(
            "kr69@ptyes", "prasanta kr das", 500L, "PNX209E759056E04B27A7"
        )
        val derived = OwnerCore.upiOpenVariantsFromIntent(full)
        assertEquals(listOf("no_name", "universal", "minimal"), derived.map { it.id })
        assertEquals("upi://pay?pa=kr69@ptyes&am=5.00&cu=INR", derived[0].intent)
        assertEquals(
            "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=5.00&cu=INR",
            derived[1].intent
        )
        assertEquals("upi://pay?pa=kr69@ptyes&am=5.00", derived[2].intent)
    }

    @Test
    fun `status pill label never truncates into a wrong claim`() {
        assertEquals("Auto-confirmed", OwnerCore.statusPillLabel("confirmed", true))
        assertEquals("Confirmed by owner", OwnerCore.statusPillLabel("confirmed", false))
        assertEquals(
            "Auto-confirmed \u2022 Notification matched",
            OwnerCore.statusFullLabel("confirmed", true)
        )
        assertEquals("Pending", OwnerCore.statusPillLabel("pending", false))
    }

    @Test
    fun `receipt text wraps by measured width instead of cutting off`() {
        val measure = { text: String -> text.length * 10f }
        val wrapped = OwnerCore.wrapTextByWidth(
            "Status: Auto-confirmed Notification matched", 160f, measure
        )
        assertTrue(wrapped.size > 1)
        wrapped.forEach { assertTrue(measure(it) <= 160f) }
        assertEquals(
            "Status: Auto-confirmed Notification matched",
            wrapped.joinToString(" ")
        )
        // Long unbroken token (reference) hard-splits, never overflows.
        val ref = OwnerCore.wrapTextByWidth("Reference: PNX209E759056E04B27A7", 100f, measure)
        ref.forEach { assertTrue(measure(it) <= 100f) }
        assertEquals(
            "Reference:PNX209E759056E04B27A7",
            ref.joinToString("").replace(" ", "")
        )
    }

    @Test
    fun `json null never surfaces as literal null text`() {
        assertEquals("", OwnerCore.cleanNullableString(null))
        assertEquals("", OwnerCore.cleanNullableString("null"))
        assertEquals("", OwnerCore.cleanNullableString(" NULL "))
        assertEquals("", OwnerCore.cleanNullableString("  "))
        assertEquals("Coffee", OwnerCore.cleanNullableString(" Coffee "))
    }

    @Test
    fun `utc timestamps display in IST`() {
        // SQLite-style UTC, crossing midnight into the next IST day
        assertEquals("02 Jan, 12:15 AM IST", OwnerCore.formatIst("2027-01-01 18:45:00"))
        assertEquals("01 Jan, 05:30 AM IST", OwnerCore.formatIst("2027-01-01 00:00:00"))
        // ISO with Z and with an explicit offset
        assertEquals("02 Jan, 12:15 AM IST", OwnerCore.formatIst("2027-01-01T18:45:00Z"))
        assertEquals("02 Jan, 12:15 AM IST", OwnerCore.formatIst("2027-01-01T23:45:00+05:00"))
        // Fractional seconds and blank/null input
        assertEquals("02 Jan, 12:15 AM IST", OwnerCore.formatIst("2027-01-01 18:45:00.123456"))
        assertEquals("", OwnerCore.formatIst(null))
        assertEquals("", OwnerCore.formatIst("null"))
        assertEquals("", OwnerCore.formatIst(""))
        // Unknown values stay visible instead of being hidden
        assertEquals("not-a-date", OwnerCore.formatIst("not-a-date"))
    }

    @Test
    fun `friendlyApiError maps Stage 1 error codes cleanly`() {
        assertTrue(OwnerCore.friendlyApiError(403, "not_owner", "").contains("allowlist"))
        assertTrue(OwnerCore.friendlyApiError(409, "duplicate_utr", "").contains("Duplicate UTR"))
        assertTrue(OwnerCore.friendlyApiError(401, "refresh_token_reused", "").contains("sign in again"))
    }

    @Test
    fun `pa verbatim at sign in qr and intent, legacy percent40 normalises`() {
        val full = OwnerCore.buildUpiIntent(
            "kr69@ptyes", "prasanta kr das", 100L, "PNX12345678", "PAYNEX PNX12345678"
        )
        assertEquals(
            "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR" +
                "&tr=PNX12345678&tn=PAYNEX%20PNX12345678",
            full
        )
        assertFalse(full.contains("%40"))
        OwnerCore.buildUpiOpenVariants("kr69@ptyes", "prasanta kr das", 100L).forEach {
            assertTrue(it.intent.startsWith("upi://pay?pa=kr69@ptyes"))
            assertFalse(it.intent.contains("%40"))
        }
        // Orders minted before this change carry %40 pa.
        assertEquals(
            "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR",
            OwnerCore.simplifyUpiIntent(
                "upi://pay?pa=kr69%40ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR&tr=PNX12345678",
                "universal"
            )
        )
    }

    @Test
    fun `intent copy is honest and mobile guidance never invents a number`() {
        assertTrue(OwnerCore.UPI_INTENT_MAY_BE_BLOCKED_LABEL.contains("may be blocked"))
        assertTrue(OwnerCore.UPI_INTENT_NOTICE.contains("NPCI"))
        assertTrue(OwnerCore.UPI_INTENT_NOTICE.contains("1 April 2024"))
        assertTrue(OwnerCore.UPI_INTENT_NOTICE.contains("not guaranteed"))
        assertTrue(OwnerCore.UPI_INTENT_NOTICE.contains("Scanning the QR code is the reliable way"))
        assertEquals("9876543210", OwnerCore.mobileFromUpiId("9876543210@paytm"))
        assertNull(OwnerCore.mobileFromUpiId("kr69@ptyes"))
        assertNull(OwnerCore.mobileFromUpiId("1234567890@paytm"))
        val generic = OwnerCore.mobilePaymentGuidance("kr69@ptyes", "prasanta kr das", 100L)
        assertTrue(generic.contains("Pay to mobile number"))
        assertTrue(generic.contains("\u20B91.00"))
        assertFalse(generic.contains(Regex("\\d{10}")))
        val withNumber = OwnerCore.mobilePaymentGuidance("9876543210@paytm", "A B", 500L)
        assertTrue(withNumber.contains("mobile number 9876543210"))
        assertTrue(withNumber.contains("\u20B95.00"))
    }
}
