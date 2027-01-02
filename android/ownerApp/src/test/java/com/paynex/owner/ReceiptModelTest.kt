package com.paynex.owner

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure receipt model: honest status/footer, template tiers, and the
 * receipt-reference QR payload (never a payment intent). The Canvas
 * renderer itself needs a device/emulator and is not exercised here.
 */
class ReceiptModelTest {

    private fun order(
        status: String = "confirmed",
        autoConfirmed: Boolean = false,
        reference: String = "PAYNEX-TEST-001"
    ) = OrderUi(
        id = "ord_123",
        reference = reference,
        payableAmountMinor = 25000L,
        status = status,
        note = "Tea stall",
        upiIntent = "upi://pay?pa=owner@upi",
        utrMasked = "4123••••901",
        createdAt = "2027-01-02T05:00:00Z",
        expiresAt = "",
        observedAt = "",
        confirmedAt = "2027-01-02T05:01:00Z",
        rejectionReason = "",
        customerName = "Rahul",
        offsetPaise = 7,
        appSource = "PhonePe",
        autoConfirmed = autoConfirmed
    )

    @Test
    fun `auto-confirmed is lime, honestly labelled, footer guard replaces owner claim`() {
        val settings = OwnerSettings(
            receiptTemplate = "classic",
            receiptFooter = "Confirmed by owner. Thank you!"
        )
        val model = ReceiptModelBuilder.build(
            order(autoConfirmed = true), settings, "Owner Name", "owner@okbank"
        )
        assertEquals("Auto-confirmed • Notification matched", model.statusLabel)
        assertEquals(ReceiptStatusTone.LIME, model.statusTone)
        assertFalse(model.footerLines.any { it.startsWith("Confirmed by owner") })
        assertTrue(model.footerLines.any { it.contains("Bank verified: No") })
        assertTrue(
            model.footerLines.contains(
                "Internal ledger receipt — not a bank statement."
            )
        )
    }

    @Test
    fun `status tones - confirmed lime, observed and pending amber, expired muted`() {
        val settings = OwnerSettings()
        fun tone(status: String) =
            ReceiptModelBuilder.build(order(status = status), settings, "O", "o@upi").statusTone
        assertEquals(ReceiptStatusTone.LIME, tone("confirmed"))
        assertEquals(ReceiptStatusTone.AMBER, tone("observed_paid"))
        assertEquals(ReceiptStatusTone.AMBER, tone("pending"))
        assertEquals(ReceiptStatusTone.MUTED, tone("expired"))
        assertEquals(ReceiptStatusTone.MUTED, tone("rejected"))
        val observed = ReceiptModelBuilder.build(
            order(status = "observed_paid"), settings, "O", "o@upi"
        )
        assertEquals("Observed paid — review needed", observed.statusLabel)
    }

    @Test
    fun `template tiers - minimal core only, detailed adds order id offset source`() {
        val minimal = ReceiptModelBuilder.build(
            order(), OwnerSettings(receiptTemplate = "minimal"), "O", "o@upi"
        )
        assertEquals(
            listOf("Status", "Reference", "Payee", "UPI ID"),
            minimal.details.map { it.label }
        )

        val classic = ReceiptModelBuilder.build(
            order(), OwnerSettings(receiptTemplate = "classic"), "O", "o@upi"
        )
        val classicLabels = classic.details.map { it.label }
        assertTrue(classicLabels.containsAll(listOf("Note", "Customer", "UTR", "Time")))
        assertFalse(classicLabels.contains("Order ID"))

        val detailed = ReceiptModelBuilder.build(
            order(), OwnerSettings(receiptTemplate = "detailed"), "O", "o@upi"
        )
        val byLabel = detailed.details.associate { it.label to it.value }
        assertEquals("ord_123", byLabel["Order ID"])
        assertEquals("+7p", byLabel["Paise offset"])
        assertEquals("PhonePe", byLabel["Source app"])
        // Time is IST-formatted, UTR stays masked as supplied.
        assertTrue(byLabel.getValue("Time").endsWith("IST"))
        assertEquals("4123••••901", byLabel["UTR"])
    }

    @Test
    fun `qr payload is a receipt reference, never a payment intent`() {
        val longRef = "PAYNEX-VERY-LONG-REFERENCE-0123456789-ABCDEFGHIJKLMNOP"
        val model = ReceiptModelBuilder.build(
            order(autoConfirmed = true, reference = longRef),
            OwnerSettings(), "O", "o@upi"
        )
        assertTrue(model.qrPayload.startsWith("PAYNEX receipt $longRef INR 250.00 "))
        assertFalse(model.qrPayload.contains("upi://"))
        assertEquals(longRef, model.reference)
    }

    @Test
    fun `custom footer still gains bank-verified and internal-ledger lines`() {
        val model = ReceiptModelBuilder.build(
            order(), OwnerSettings(receiptFooter = "Thank you!"), "O", "o@upi"
        )
        assertEquals(
            listOf(
                "Thank you!",
                "Bank verified: No.",
                "Internal ledger receipt — not a bank statement."
            ),
            model.footerLines
        )
    }

    @Test
    fun `receiptLines text version matches model and keeps footer guard`() {
        val settings = OwnerSettings(
            receiptTemplate = "detailed",
            receiptFooter = "Confirmed by owner. Thank you!"
        )
        val lines = ShareExport.receiptLines(
            order(autoConfirmed = true), settings, "Owner Name", "owner@okbank"
        )
        assertEquals("PAYNEX ONE — Receipt", lines.first())
        assertTrue(lines.contains("Amount: ₹250.00"))
        assertTrue(lines.contains("Status: Auto-confirmed • Notification matched"))
        assertTrue(lines.contains("UPI: owner@okbank"))
        assertTrue(lines.contains("Order ID: ord_123"))
        assertFalse(lines.any { it.startsWith("Confirmed by owner") })
        assertEquals(
            "Internal ledger receipt — not a bank statement.", lines.last()
        )
    }
}
