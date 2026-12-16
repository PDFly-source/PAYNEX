package com.paynex.owner

/**
 * Pure client-side validation for native premium create forms.
 * The Worker remains the authority and validates every field again.
 */
internal object NativePremiumFormValidation {
    private val merchantIdPattern = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
    private val emailPattern = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

    fun isValid(
        moduleId: String,
        merchantId: String,
        primary: String,
        secondary: String,
        third: String,
        fourth: String,
        fifth: String = ""
    ): Boolean {
        if (!merchantId.trim().matches(merchantIdPattern) || primary.isBlank()) return false
        return when (moduleId) {
            "products-services" -> {
                val kind = secondary.ifBlank { "product" }.trim()
                val amount = third.trim().toLongOrNull()
                val allowedKinds = setOf("subscription", "product", "digital_product", "booking",
                    "wallet_topup", "membership", "donation", "invoice", "custom")
                amount != null && amount > 0 && kind in allowedKinds &&
                    (kind !in setOf("subscription", "membership") ||
                        fourth.trim().toIntOrNull()?.let { it in 1..3660 } == true)
            }
            "customers" -> primary.trim().length in 2..80 &&
                (third.isBlank() || third.trim().matches(emailPattern))
            "discounts" -> {
                val kind = secondary.ifBlank { "percent" }.trim()
                val value = third.trim().toIntOrNull()
                primary.trim().uppercase().matches(Regex("^[A-Z0-9_-]{3,40}$")) &&
                    kind in setOf("percent", "fixed") && value != null && value > 0 &&
                    (kind != "percent" || value <= 100) &&
                    (fourth.isBlank() || fourth.trim().toLongOrNull()?.let { it >= 0L } == true) &&
                    (fifth.isBlank() || fifth.trim().toLongOrNull()?.let { it >= 0L } == true)
            }
            "support-inbox" -> primary.trim().length >= 3 && secondary.isNotBlank() &&
                third.ifBlank { "normal" }.trim() in setOf("low", "normal", "high", "urgent")
            "merchant-integrations" -> primary.trim().length >= 2 &&
                secondary.ifBlank { "custom" }.trim() in setOf("webhook", "erp", "accounting",
                    "crm", "analytics", "messaging", "custom") &&
                (third.isBlank() || third.trim().startsWith("https://", ignoreCase = true))
            "loyalty-rewards" -> {
                val delta = secondary.trim().toLongOrNull()
                delta != null && delta != 0L && kotlin.math.abs(delta) <= 100000L &&
                    third.trim().length >= 3
            }
            else -> false
        }
    }
}
