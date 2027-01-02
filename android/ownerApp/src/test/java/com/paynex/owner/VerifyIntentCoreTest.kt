package com.paynex.owner

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VerifyIntentCoreTest {

    @Test
    fun `ocr extraction finds utr amount payee time success`() {
        val fields = VerifyIntentCore.extractOcrFields(
            """
            Payment successful
            Paid to Example Owner
            example@ptyes
            ₹250.00
            UTR: 412345678901
            02 Jan 2027 at 3:45 pm
            """.trimIndent()
        )
        assertEquals("412345678901", fields.utr)
        assertEquals(25000L, fields.amountMinor)
        assertEquals("example@ptyes", fields.payeeVpa)
        assertTrue(fields.success)
        assertFalse(fields.failed)
        // 15:45 IST = 10:15 UTC
        assertTrue(fields.paidAtIso!!.startsWith("2027-01-02T10:15"))
    }

    @Test
    fun `ocr extraction is conservative on junk and failure`() {
        val junk = VerifyIntentCore.extractOcrFields("hello world 12345")
        assertNull(junk.utr)
        assertNull(junk.amountMinor)
        val failed = VerifyIntentCore.extractOcrFields(
            "Payment failed ₹100 UTR 412345678901"
        )
        assertTrue(failed.failed)
        assertEquals("412345678901", failed.utr)
        // Longer digit runs are not a UTR.
        assertNull(VerifyIntentCore.extractOcrFields("ref 1234567890123456").utr)
    }

    @Test
    fun `utr validation is exactly 12 digits`() {
        assertTrue(VerifyIntentCore.isValidUtr12("4123 4567 8901"))
        assertFalse(VerifyIntentCore.isValidUtr12("41234567890"))
        assertFalse(VerifyIntentCore.isValidUtr12("UTR444000111"))
    }

    @Test
    fun `payee matching vpa name mismatch unknown`() {
        assertEquals(true, VerifyIntentCore.payeeMatches(
            "shop@paytm", "Example Owner", "SHOP@paytm", null))
        assertEquals(false, VerifyIntentCore.payeeMatches(
            "shop@paytm", "Example Owner", "other@paytm", null))
        assertEquals(true, VerifyIntentCore.payeeMatches(
            null, "Example Owner Stores", null, "Example Owner"))
        assertEquals(false, VerifyIntentCore.payeeMatches(
            null, "Example Owner", null, "Someone Else"))
        assertNull(VerifyIntentCore.payeeMatches("shop@paytm", "Example", null, null))
    }

    @Test
    fun `merchant intent has pa pn mc tr tn am cu mode orgid`() {
        val intent = VerifyIntentCore.buildMerchantUpiIntent(
            "yourshop@paytm", "Example Store", 500, "PNXTEST123456",
            "5411", "123456", "PAYNEX test"
        )
        assertEquals(
            "upi://pay?pa=yourshop@paytm&pn=Example%20Store&mc=5411" +
                "&tr=PNXTEST123456&tn=PAYNEX%20test&am=5.00&cu=INR&mode=02&orgid=123456",
            intent
        )
        assertTrue(VerifyIntentCore.isMerchantIntent(intent))
        assertFalse(VerifyIntentCore.isMerchantIntent("upi://pay?pa=a@b&am=5.00&cu=INR"))
    }

    @Test
    fun `merchant intent rejects bad mcc`() {
        var threw = false
        try {
            VerifyIntentCore.buildMerchantUpiIntent(
                "yourshop@paytm", "Example Store", 500, "PNXTEST123456", "54"
            )
        } catch (_: IllegalArgumentException) {
            threw = true
        }
        assertTrue(threw)
    }

    @Test
    fun `settings defaults screenshot utr on merchant off and roundtrip`() {
        val defaults = OwnerSettings()
        assertTrue(defaults.autoConfirmScreenshotUtrEnabled)
        assertFalse(defaults.merchantIntentEnabled)
        assertFalse(defaults.merchantModeActive)
        val configured = defaults.copy(
            merchantIntentEnabled = true,
            merchantVpa = "yourshop@paytm",
            merchantName = "Example Store",
            merchantMcc = "5411",
            merchantOrgid = "123456",
            merchantProvider = "paytm",
            merchantVerifiedAttested = true
        )
        assertTrue(configured.merchantModeActive)
        val restored = OwnerSettings.fromJson(JSONObject(configured.toJson().toString()))
        assertTrue(restored.autoConfirmScreenshotUtrEnabled)
        assertTrue(restored.merchantModeActive)
        assertEquals("yourshop@paytm", restored.merchantVpa)
        assertEquals("5411", restored.merchantMcc)
    }

    @Test
    fun `labels and guide are honest`() {
        assertEquals(
            "Auto-confirmed • Screenshot/UTR matched",
            VerifyIntentCore.SCREENSHOT_UTR_LABEL
        )
        assertTrue(VerifyIntentCore.SCREENSHOT_UTR_RISK_NOTE.contains("fake"))
        assertTrue(VerifyIntentCore.MERCHANT_INTENT_NOTICE.contains("cannot"))
        assertEquals(5, VerifyIntentCore.MERCHANT_SETUP_GUIDE.size)
    }
}
