package com.paynex.localproof

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NotificationParserTest {
    @Test fun parsesRupeeAmountAndCreditDirection() {
        val result = NotificationParser.parse("₹1,234.50 credited to your account")
        assertEquals(123450L, result.amountMinor)
        assertEquals("credit", result.direction)
        assertTrue(result.hasSignal)
    }

    @Test fun parsesRsAmountAndDebitDirection() {
        val result = NotificationParser.parse("Rs. 75.25 sent successfully")
        assertEquals(7525L, result.amountMinor)
        assertEquals("debit", result.direction)
    }

    @Test fun parsesReferenceWithoutAmount() {
        val result = NotificationParser.parse("UPI reference: ABCD1234567890 received")
        assertNull(result.amountMinor)
        assertEquals("ABCD1234567890", result.utr)
        assertEquals("credit", result.direction)
    }

    @Test fun ambiguousDirectionRemainsUnknown() {
        val result = NotificationParser.parse("₹10 received; ₹5 paid")
        assertEquals("unknown", result.direction)
    }

    @Test fun missingSignalIsIgnored() {
        val result = NotificationParser.parse("Your UPI app is ready")
        assertFalse(result.hasSignal)
        assertNull(result.amountMinor)
        assertNull(result.utr)
    }

    @Test fun malformedOrZeroAmountsDoNotBecomePaymentEvidence() {
        assertNull(NotificationParser.parse("₹0.00 credited").amountMinor)
        assertNull(NotificationParser.parse("₹999999999999999999999999 credited").amountMinor)
    }

    @Test fun doesNotInventDirectionFromAmountAlone() {
        val result = NotificationParser.parse("INR 100.00")
        assertEquals("unknown", result.direction)
    }
}
