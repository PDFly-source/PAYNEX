package com.paynex.owner

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OwnerCoreTest {

    @Test
    fun `money is rendered from exact minor units`() {
        assertEquals("₹1500.00", OwnerCore.formatMinor(150000))
        assertEquals("₹0.07", OwnerCore.formatMinor(7))
        assertEquals("—", OwnerCore.formatMinor(0))
        assertEquals("—", OwnerCore.formatMinor(-1))
    }

    @Test
    fun `amounts parse to paise and reject junk`() {
        assertEquals(150050L, OwnerCore.parseAmountToMinor("1500.5"))
        assertEquals(150000L, OwnerCore.parseAmountToMinor("1500"))
        assertEquals(99L, OwnerCore.parseAmountToMinor("0.99"))
        assertNull(OwnerCore.parseAmountToMinor("0"))
        assertNull(OwnerCore.parseAmountToMinor("-5"))
        assertNull(OwnerCore.parseAmountToMinor("1.234"))
        assertNull(OwnerCore.parseAmountToMinor("abc"))
        assertNull(OwnerCore.parseAmountToMinor(""))
        assertNull(OwnerCore.parseAmountToMinor("1e3"))
    }

    @Test
    fun `upi ids are validated before any intent is built`() {
        assertTrue(OwnerCore.isValidUpiId("kr69@ptyes"))
        assertTrue(OwnerCore.isValidUpiId("owner.personal-1@okhdfcbank"))
        assertFalse(OwnerCore.isValidUpiId("kr69"))
        assertFalse(OwnerCore.isValidUpiId("@ptyes"))
        assertFalse(OwnerCore.isValidUpiId("kr 69@ptyes"))
    }

    @Test
    fun `payment link amounts honour the backend bounds`() {
        assertNull(OwnerCore.linkAmountError(100L))
        assertNull(OwnerCore.linkAmountError(OwnerCore.MAX_LINK_MINOR))
        assertEquals("Payment links start at ₹1.00", OwnerCore.linkAmountError(99L))
        assertEquals("Payment links start at ₹1.00", OwnerCore.linkAmountError(0L))
        assertEquals("Payment links are capped at ₹10,00,000.00", OwnerCore.linkAmountError(OwnerCore.MAX_LINK_MINOR + 1L))
        assertEquals("Enter a valid amount, up to two decimals", OwnerCore.linkAmountError(null))
    }

    @Test
    fun `collection eligibility text never implies public eligibility`() {
        assertEquals(
            "Not eligible for public collection: personal UPI is private testing only.",
            OwnerCore.collectionEligibilityLine("personal", false, false),
        )
        assertEquals(
            "Not eligible for public collection: business UPI ownership is not verified.",
            OwnerCore.collectionEligibilityLine("business", false, false),
        )
        assertEquals(
            "Public collection eligible: business UPI with verified ownership.",
            OwnerCore.collectionEligibilityLine("business", true, true),
        )
    }

    @Test
    fun `worker url must be https`() {
        assertNull(OwnerCore.validateHttpsBase("https://paynex-api.sbn50088.workers.dev"))
        assertEquals("HTTPS Worker URL required", OwnerCore.validateHttpsBase("http://paynex-api.sbn50088.workers.dev"))
        assertEquals("HTTPS Worker URL required", OwnerCore.validateHttpsBase(""))
        assertEquals("Enter a valid Worker URL", OwnerCore.validateHttpsBase("https://"))
    }

    @Test
    fun `upi intent carries the exact amount and a bounded note`() {
        val intent = OwnerCore.upiIntent("kr69@ptyes", "OxigenDev", 150000, "Invoice 42")
        assertEquals("upi://pay?pa=kr69%40ptyes&pn=OxigenDev&am=1500.00&cu=INR&tn=Invoice%2042", intent)
    }

    @Test
    fun `collect intent uses the currently entered UPI instead of any stale profile value`() {
        val intent = OwnerCore.collectUpiIntent("new-owner@okaxis", "OxigenDev", 50000, "Invoice")
        assertTrue(intent!!.contains("pa=new-owner%40okaxis"))
        assertFalse(intent.contains("kr69%40ptyes"))
    }

    @Test
    fun `upi intent refuses an invalid payee or amount`() {
        assertNull(OwnerCore.upiIntent("kr69", "OxigenDev", 150000, "x"))
        assertNull(OwnerCore.upiIntent("kr69@ptyes", "OxigenDev", 0, "x"))
    }

    @Test
    fun `upi intent falls back to a neutral payee name`() {
        val intent = OwnerCore.upiIntent("kr69@ptyes", "   ", 100, "")
        assertEquals("upi://pay?pa=kr69%40ptyes&pn=PAYNEX&am=1.00&cu=INR&tn=", intent)
    }

    @Test
    fun `keys are masked and never shown in full`() {
        assertEquals("not connected", OwnerCore.maskKey(""))
        assertEquals("••••", OwnerCore.maskKey("short"))
        assertEquals("pn_l••••9f2a", OwnerCore.maskKey("pn_live_0123456789f2a"))
    }

    @Test
    fun `session state covers missing active and expired sessions`() {
        // A realistic wall clock, because the default TTL is 12 hours and a small
        // synthetic clock would push `now - ttl` below zero and mean "never signed in".
        val now = 1_760_000_000_000L
        assertEquals(SessionState.NONE, OwnerCore.sessionState(0L, now))
        assertEquals(SessionState.NONE, OwnerCore.sessionState(-1L, now))
        assertEquals(SessionState.ACTIVE, OwnerCore.sessionState(now - 1000L, now))
        // JUnit 4 puts the failure message first, so keep the message form explicit.
        assertEquals(
            "a session exactly at its TTL is still valid",
            SessionState.ACTIVE,
            OwnerCore.sessionState(now - OwnerCore.DEFAULT_SESSION_TTL_MS, now),
        )
        assertEquals(
            "one millisecond past the TTL expires the session",
            SessionState.EXPIRED,
            OwnerCore.sessionState(now - OwnerCore.DEFAULT_SESSION_TTL_MS - 1L, now),
        )
        assertEquals(SessionState.EXPIRED, OwnerCore.sessionState(now - 5000L, now, ttlMs = 1000L))
    }

    @Test
    fun `authorisation failures are described honestly`() {
        assertTrue(OwnerCore.describeApiError(401, "{}").contains("Not authorised"))
        assertTrue(OwnerCore.describeApiError(403, "{}").contains("Not authorised"))
        assertEquals("Endpoint not available (404).", OwnerCore.describeApiError(404, ""))
        assertTrue(OwnerCore.describeApiError(503, "").contains("unavailable"))
        assertTrue(OwnerCore.describeApiError(422, "bad\namount").contains("422"))
        assertFalse(OwnerCore.describeApiError(422, "bad\namount").contains("\n"))
    }

    @Test
    fun signInErrorsNameTheRealCause() {
        assertTrue(OwnerCore.describeSignInError(404, "{\"error\":\"Not found\"}").contains("not deployed"))
        assertTrue(OwnerCore.describeSignInError(401, "Unauthorised").contains("not recognised"))
        assertTrue(OwnerCore.describeSignInError(403, "Forbidden").contains("not authorised"))
        assertTrue(OwnerCore.describeSignInError(429, "slow down").contains("Too many"))
        assertTrue(OwnerCore.describeSignInError(503, "down").contains("unavailable"))
        assertFalse(OwnerCore.describeSignInError(404, "Not found").contains("wrong key"))
    }

    @Test
    fun googleAvailabilityTracksWorkerConfiguration() {
        assertEquals(OwnerCore.GoogleAvailability.NOT_DEPLOYED, OwnerCore.googleAvailability(false, "missing", false, ""))
        assertEquals(OwnerCore.GoogleAvailability.NO_CLIENT_ID, OwnerCore.googleAvailability(true, "missing", true, ""))
        assertEquals(OwnerCore.GoogleAvailability.NO_OWNER_EMAIL, OwnerCore.googleAvailability(true, "native", false, "client.apps.googleusercontent.com"))
        assertEquals(OwnerCore.GoogleAvailability.READY, OwnerCore.googleAvailability(true, "native", true, "client.apps.googleusercontent.com"))
        assertTrue(OwnerCore.describeGoogleAvailability(OwnerCore.GoogleAvailability.NOT_DEPLOYED).contains("does not expose native sign-in"))
        assertTrue(OwnerCore.describeGoogleAvailability(OwnerCore.GoogleAvailability.NO_OWNER_EMAIL).contains("ADMIN_EMAIL"))
    }
}
