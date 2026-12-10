package com.paynex.localproof

import java.math.BigDecimal

/** Parses only the small notification fragment held in memory; callers must discard raw text. */
data class ParsedNotification(
    val amountMinor: Long?,
    val utr: String?,
    val direction: String
) {
    val hasSignal: Boolean get() = amountMinor != null || !utr.isNullOrBlank()
}

object NotificationParser {
    private val amountPattern = Regex("(?i)(?:INR|Rs\\.?|₹)\\s*([0-9,]+(?:\\.[0-9]{1,2})?)")
    private val referencePattern = Regex("(?i)\\b(?:UTR|RRN|UPI REF(?:ERENCE)?|REF(?:ERENCE)? NO)\\s*[:#-]?\\s*([A-Z0-9]{8,22})\\b")
    private val creditPattern = Regex("(?i)\\b(credited|received|deposited|credit to|added to)\\b")
    private val debitPattern = Regex("(?i)\\b(debited|sent|paid|withdrawn|spent|debit from)\\b")

    fun parse(text: String): ParsedNotification {
        val amountMinor = amountPattern.find(text)?.groupValues?.getOrNull(1)
            ?.replace(",", "")
            ?.let { raw ->
                try {
                    BigDecimal(raw).movePointRight(2).longValueExact().takeIf { it > 0 }
                } catch (_: ArithmeticException) {
                    null
                } catch (_: NumberFormatException) {
                    null
                }
            }
        val utr = referencePattern.find(text)?.groupValues?.getOrNull(1)
        val credit = creditPattern.containsMatchIn(text)
        val debit = debitPattern.containsMatchIn(text)
        val direction = when {
            credit && !debit -> "credit"
            debit && !credit -> "debit"
            else -> "unknown"
        }
        return ParsedNotification(amountMinor, utr, direction)
    }
}
