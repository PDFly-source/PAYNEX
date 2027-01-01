package com.paynex.owner

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class Stage15CoreTest {

    @Test
    fun `credit notification parses amount and utr`() {
        val parsed = Stage15Core.parseCreditNotification(
            "com.phonepe.app", "PhonePe",
            "You received ₹250.00 from Rahul. UTR 412345678901"
        )
        assertNotNull(parsed)
        assertEquals(25000L, parsed!!.amountMinor)
        assertEquals("412345678901", parsed.utr)
    }

    @Test
    fun `otp notification is rejected before any scan`() {
        assertNull(Stage15Core.parseCreditNotification(
            "com.phonepe.app", "OTP", "Your OTP is 123456. Do not share. ₹500 received"
        ))
        assertNull(Stage15Core.parseCreditNotification(
            "com.google.android.apps.nbu.paisa.user", "GPay",
            "123456 is your one-time password for payment"
        ))
    }

    @Test
    fun `debit and non-credit notifications are rejected`() {
        assertNull(Stage15Core.parseCreditNotification(
            "net.one97.paytm", "Paytm", "₹100 debited from your account"
        ))
        assertNull(Stage15Core.parseCreditNotification(
            "net.one97.paytm", "Paytm", "Your balance is ₹1,000"
        ))
    }

    @Test
    fun `custom parser rule supplies amount and utr`() {
        val rule = ParserRule("1", "Bank", "", "CR\\s+Rs\\.?\\s*([0-9,]+(?:\\.[0-9]{1,2})?)",
            "Ref\\s*([A-Za-z0-9]{8,22})", true)
        val parsed = Stage15Core.parseCreditNotification(
            "com.bank.app", "Bank", "CR Rs. 1,499.50 Ref ABC123456789", listOf(rule)
        )
        assertNotNull(parsed)
        assertEquals(149950L, parsed!!.amountMinor)
        assertEquals("ABC123456789", parsed.utr)
    }

    @Test
    fun `countdown labels expiry`() {
        val now = Instant.parse("2027-01-02T00:00:00Z")
        assertEquals("10m 0s left", Stage15Core.countdownLabel("2027-01-02T00:10:00Z", now))
        assertTrue(Stage15Core.countdownLabel("2027-01-01T23:57:00Z", now).startsWith("Expired"))
        assertEquals("", Stage15Core.countdownLabel("null", now))
        assertEquals("", Stage15Core.countdownLabel(null, now))
    }

    @Test
    fun `success rate and percent`() {
        assertEquals(80, Stage15Core.successRatePercent(8, 1, 1))
        assertNull(Stage15Core.successRatePercent(0, 0, 0))
        assertEquals(0.5f, Stage15Core.percentOf(50, 100))
        assertEquals(0f, Stage15Core.percentOf(50, 0))
    }

    @Test
    fun `hmac is deterministic hex`() {
        val sig = Stage15Core.hmacSha256Hex("secret", "payload")
        assertEquals(64, sig.length)
        assertEquals(sig, Stage15Core.hmacSha256Hex("secret", "payload"))
        assertFalse(sig == Stage15Core.hmacSha256Hex("other", "payload"))
    }

    @Test
    fun `pin hash verifies and rejects`() {
        val stored = Stage15Core.hashPin("2468")
        assertTrue(Stage15Core.verifyPin("2468", stored))
        assertFalse(Stage15Core.verifyPin("0000", stored))
        assertFalse(stored.contains("2468"))
    }

    @Test
    fun `backup encrypt decrypt round trip`() {
        val envelope = Stage15Core.encryptBackup("{\"settings\":{}}", "correct horse")
        assertEquals("{\"settings\":{}}", Stage15Core.decryptBackup(envelope, "correct horse"))
        var failed = false
        try {
            Stage15Core.decryptBackup(envelope, "wrong password")
        } catch (_: Exception) {
            failed = true
        }
        assertTrue(failed)
    }

    @Test
    fun `settings default auto-confirm on and round trip`() {
        assertTrue(OwnerSettings().autoConfirmEnabled)
        val restored = OwnerSettings.fromJson(
            OwnerSettings(autoConfirmEnabled = false, dailyTargetMinor = 50000).toJson()
        )
        assertFalse(restored.autoConfirmEnabled)
        assertEquals(50000L, restored.dailyTargetMinor)
    }

    @Test
    fun `csv escape quotes commas`() {
        assertEquals("plain", Stage15Core.csvEscape("plain"))
        assertEquals("\"a,b\"", Stage15Core.csvEscape("a,b"))
    }
}
