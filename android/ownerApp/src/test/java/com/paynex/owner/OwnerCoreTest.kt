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
        assertTrue(OwnerCore.isValidUpiId("kr69@ptyes"))
        assertFalse(OwnerCore.isValidUpiId("kr69"))
        assertFalse(OwnerCore.isValidUpiId("@ptyes"))
        assertFalse(OwnerCore.isValidUpiId("kr 69@ptyes"))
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
        val intent = OwnerCore.buildUpiIntent("kr69@ptyes", "prasanta kr das", 500L, "PNX123456", "Coffee")
        assertEquals(
            "upi://pay?pa=kr69%40ptyes&pn=prasanta%20kr%20das&am=5.00&cu=INR&tr=PNX123456&tn=Coffee",
            intent
        )
    }

    @Test
    fun `friendlyApiError maps Stage 1 error codes cleanly`() {
        assertTrue(OwnerCore.friendlyApiError(403, "not_owner", "").contains("allowlist"))
        assertTrue(OwnerCore.friendlyApiError(409, "duplicate_utr", "").contains("Duplicate UTR"))
        assertTrue(OwnerCore.friendlyApiError(401, "refresh_token_reused", "").contains("sign in again"))
    }
}
