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
    fun `exact Slice credit parses 1 rupee and ignores available balance`() {
        // Device evidence 2027-01-02, verbatim notification text.
        val parsed = Stage15Core.parseCreditNotification(
            "indwin.c3.shareapp", "Slice",
            "UPI payment received! You've got \u20B91 from Prasanta Kumar Das " +
                "in your slice bank a/c xx8753. Avl Bal \u20B922.70"
        )
        assertNotNull(parsed)
        assertEquals(100L, parsed!!.amountMinor)
        assertEquals("", parsed.utr)
    }

    @Test
    fun `exact Paytm credit parses 1 rupee with no utr`() {
        val parsed = Stage15Core.parseCreditNotification(
            "net.one97.paytm", "Paytm",
            "Received \u20B91 from Prasanta Kumar Das. Deposited in Slice bank account."
        )
        assertNotNull(parsed)
        assertEquals(100L, parsed!!.amountMinor)
        assertEquals("", parsed.utr)
    }

    @Test
    fun `13-48 IST exact Slice and Paytm texts parse 1 rupee no utr`() {
        // Other person paid Rs1 at 13:48; notifications verbatim shapes.
        val slice = Stage15Core.parseCreditNotificationWithReason(
            "indwin.c3.shareapp", "slice",
            "You've got \u20B91 from MRINMOY KUMAR DAS in your slice bank " +
                "a/c xx8753. Avl. Bal \u20B923.70"
        )
        assertNotNull(slice.ignoreReason ?: "", slice.parsed)
        assertEquals(100L, slice.parsed!!.amountMinor)
        assertEquals("", slice.parsed.utr)
        val paytm = Stage15Core.parseCreditNotificationWithReason(
            "net.one97.paytm", "Paytm",
            "Received \u20B91 from Mrinmoy Kuma. Deposited in your Slice " +
                "Small Finance Bank Ltd - 8753"
        )
        assertNotNull(paytm.ignoreReason ?: "", paytm.parsed)
        assertEquals(100L, paytm.parsed!!.amountMinor)
        assertEquals("", paytm.parsed.utr)
        // Truncated lock-screen variants still parse the credit amount.
        val sliceShort = Stage15Core.parseCreditNotification(
            "indwin.c3.shareapp", "",
            "You've got \u20B91 from MRINMOY KUMAR DAS in your slice bank a/c xx8753. Avl. Bal..."
        )
        assertEquals(100L, sliceShort!!.amountMinor)
    }

    @Test
    fun `balance amount is never taken as the credit amount`() {
        val parsed = Stage15Core.parseCreditNotification(
            "indwin.c3.shareapp", "Slice",
            "Avl Bal \u20B922.70. You received \u20B95 from Rahul."
        )
        assertNotNull(parsed)
        assertEquals(500L, parsed!!.amountMinor)
        val balanceOnly = Stage15Core.parseCreditNotificationWithReason(
            "indwin.c3.shareapp", "Slice", "Payment received. Avl Bal \u20B922.70"
        )
        assertNull(balanceOnly.parsed)
        assertEquals(
            "no_credit_amount_balance_only_or_missing", balanceOnly.ignoreReason
        )
    }

    @Test
    fun `ignore reasons are reported for diagnostics`() {
        assertEquals(
            "otp_rejected",
            Stage15Core.parseCreditNotificationWithReason(
                "net.one97.paytm", "Paytm", "Your OTP is 123456. Do not share."
            ).ignoreReason
        )
        assertEquals(
            "no_credit_wording",
            Stage15Core.parseCreditNotificationWithReason(
                "net.one97.paytm", "Paytm", "Your balance is \u20B91,000"
            ).ignoreReason
        )
        assertEquals(
            "blank_notification_text",
            Stage15Core.parseCreditNotificationWithReason(
                "indwin.c3.shareapp", "", ""
            ).ignoreReason
        )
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
    fun `all notification extras combine so inbox lines amount is seen`() {
        // bigText promo must not shadow the real credit in text-lines.
        val combined = Stage15Core.combineNotificationText(listOf(
            "Tap to view offers", null, "", "UPI payment received!",
            "You've got \u20B91 from Prasanta Kumar Das. Avl Bal \u20B922.70",
            "UPI payment received!"
        ))
        val parsed = Stage15Core.parseCreditNotification(
            "indwin.c3.shareapp", "Slice", combined
        )
        assertNotNull(parsed)
        assertEquals(100L, parsed!!.amountMinor)
    }

    @Test
    fun `dedupe key stable for rescan, differs for new credit`() {
        val a = Stage15Core.notificationDedupeKey("net.one97.paytm", 1000L, 100L, "")
        assertEquals(a, Stage15Core.notificationDedupeKey("net.one97.paytm", 1000L, 100L, ""))
        assertTrue(a != Stage15Core.notificationDedupeKey("net.one97.paytm", 2000L, 100L, ""))
        assertTrue(a != Stage15Core.notificationDedupeKey("indwin.c3.shareapp", 1000L, 100L, ""))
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
    fun `saved empty localproof apps and disabled flag migrate to Paytm Slice enabled`() {
        // Settings document saved by the older build on the device.
        val legacy = org.json.JSONObject()
            .put("local_proof_enabled", false)
            .put("local_proof_apps", org.json.JSONArray())
        val migrated = OwnerSettings.fromJson(legacy)
        assertTrue(migrated.localProofEnabled)
        assertEquals(DEFAULT_LOCAL_PROOF_APPS, migrated.localProofApps)
        assertTrue(migrated.localProofApps.containsAll(
            listOf("net.one97.paytm", "indwin.c3.shareapp")))
        assertTrue(migrated.localProofMigrationV2)

        // Missing keys migrate the same way.
        val missing = OwnerSettings.fromJson(org.json.JSONObject())
        assertTrue(missing.localProofEnabled)
        assertEquals(
            setOf("net.one97.paytm", "indwin.c3.shareapp"), missing.localProofApps
        )

        // After migration the owner's own toggles stick, even all-off.
        val ownerOff = OwnerSettings.fromJson(
            migrated.copy(
                localProofEnabled = false, localProofApps = emptySet()
            ).toJson()
        )
        assertFalse(ownerOff.localProofEnabled)
        assertTrue(ownerOff.localProofApps.isEmpty())

        // Fresh defaults: enabled, core four bank UPI apps.
        assertTrue(OwnerSettings().localProofEnabled)
        assertEquals(DEFAULT_LOCAL_PROOF_APPS, OwnerSettings().localProofApps)
        assertEquals(4, DEFAULT_LOCAL_PROOF_APPS.size)
    }

    @Test
    fun `v3 migration unions core apps once then owner toggles stick`() {
        // v2-migrated document missing Slice + LocalProof OFF: the
        // 13:48 failure shape. v3 unions core four and enables once.
        val v2doc = org.json.JSONObject()
            .put("local_proof_enabled", false)
            .put("local_proof_migration_v2", true)
            .put("local_proof_apps", org.json.JSONArray(listOf("com.phonepe.app")))
        val migrated = OwnerSettings.fromJson(v2doc)
        assertTrue(migrated.localProofEnabled)
        assertTrue(migrated.localProofApps.containsAll(DEFAULT_LOCAL_PROOF_APPS))
        assertTrue(migrated.localProofMigrationV3)
        // After v3 marker saved, owner turning Slice off sticks.
        val ownerChoice = OwnerSettings.fromJson(
            migrated.copy(
                localProofEnabled = false,
                localProofApps = setOf("com.phonepe.app")
            ).toJson()
        )
        assertFalse(ownerChoice.localProofEnabled)
        assertEquals(setOf("com.phonepe.app"), ownerChoice.localProofApps)
        // Known list uses the real Amazon package and includes FamApp.
        assertTrue(KNOWN_UPI_APPS.any { it.first == "in.amazon.mShop.android.shopping" })
        assertTrue(KNOWN_UPI_APPS.any { it.first == "com.fampay.in" })
    }

    @Test
    fun `csv escape quotes commas`() {
        assertEquals("plain", Stage15Core.csvEscape("plain"))
        assertEquals("\"a,b\"", Stage15Core.csvEscape("a,b"))
    }
}
