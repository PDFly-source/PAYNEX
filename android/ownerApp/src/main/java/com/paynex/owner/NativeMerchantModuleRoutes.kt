package com.paynex.owner

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONObject

/**
 * Merchant-key routes are deliberately separate from Owner admin API paths.
 * Each path below is an established merchant-authenticated Worker route.
 * Never put these routes in the Owner-only catalog.
 */
internal fun nativeModulesForSession(ownerSessionAvailable: Boolean): List<PremiumModule> =
    if (ownerSessionAvailable) PremiumModuleCatalog.modules
    else PremiumModuleCatalog.modules.filter { NativeMerchantModuleRoutes.path(it.id) != null }

internal fun nativeApiRouteForSession(moduleId: String, ownerSessionAvailable: Boolean, reviewStatus: String = "open"): String? {
    val module = PremiumModuleCatalog.find(moduleId) ?: return null
    return if (ownerSessionAvailable) premiumReviewQueueRoute(moduleId, module.sourceArgument, reviewStatus)
    else NativeMerchantModuleRoutes.path(moduleId)
}

/**
 * Validate an opaque merchant-owned resource identifier before inserting it into a URL
 * path segment. Restricting the alphabet prevents slash/query/fragment injection while
 * preserving UUIDs and the current alphanumeric/underscore/hyphen identifiers.
 */
internal fun merchantResourcePathSegment(value: String): String? =
    value.trim().takeIf { it.length in 1..128 && it.matches(Regex("^[A-Za-z0-9_-]+$")) }

internal object NativeMerchantModuleRoutes {
    private val routes = mapOf(
        "products-services" to "/api/v1/offers",
        "billing-subscriptions" to "/api/v1/subscriptions",
        "payment-verification" to "/api/v1/payment-attempts",
        "tax-insights" to "/api/v1/ledger/journals",
        "payment-recovery" to "/api/v1/payment-attempts",
        "merchant-workspace" to "/api/v1/summary",
        "merchant-overview" to "/api/v1/summary",
        "merchant-profile" to "/api/v1/merchant/upi",
        "merchant-payment-methods" to "/api/v1/merchant/upi",
        "upi-collection" to "/api/v1/payment-attempts",
        "collection-config" to "/api/v1/merchant/checkout-preferences",
        "merchant-integrations" to "/api/v1/merchant/provider-connections",
        "qr-upi-intent" to "/api/v1/payment-attempts",
        "transactions" to "/api/v1/transactions?limit=50&offset=0",
        "orders" to "/api/v1/orders",
        "payment-links" to "/api/v1/payment-links",
        "invoices" to "/api/v1/billing/invoices",
        "receipts-tax" to "/api/v1/billing/invoices",
        "refund-workflows" to "/api/v1/refunds",
        "reports" to "/api/v1/analytics",
        "api-management" to "/api/v1/api-keys",
        "developer-workspace" to "/api/v1/api-keys",
        "webhook-management" to "/api/v1/webhooks",
        "webhook-delivery" to "/api/v1/webhook-deliveries?limit=50&offset=0",
        "api-logs" to "/api/v1/audit-logs?limit=50",
        "security-audit" to "/api/v1/audit-logs?limit=50",
        "activity-history" to "/api/v1/audit-logs?limit=50"
    )

    fun path(moduleId: String): String? = routes[moduleId]
}

@Composable
internal fun MerchantModuleActions(
    moduleId: String,
    onAction: (String, String, JSONObject) -> Unit
) {
    var first by remember(moduleId) { mutableStateOf("") }
    var second by remember(moduleId) { mutableStateOf("") }
    var third by remember(moduleId) { mutableStateOf("") }
    var fourth by remember(moduleId) { mutableStateOf("") }
    var fifth by remember(moduleId) { mutableStateOf("") }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("MERCHANT WORKSPACE ACTIONS")
        when (moduleId) {
            "products-services" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Offer title") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Amount in paise") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Kind: product / digital_product / subscription / booking") }, singleLine = true)
                OutlinedTextField(fourth, { fourth = it }, Modifier.fillMaxWidth(), label = { Text("Duration days (subscriptions only)") }, singleLine = true)
                Button(onClick = {
                    val body = JSONObject().put("title", first.trim()).put("amount_minor", second.trim().toLongOrNull() ?: 0L)
                        .put("currency", "INR").put("kind", third.trim().ifBlank { "product" })
                    if (fourth.isNotBlank()) body.put("duration_days", fourth.trim().toIntOrNull() ?: 0)
                    onAction("/api/v1/offers", "POST", body)
                }, enabled = first.trim().length in 1..120 && (second.toLongOrNull() ?: 0L) in 1L..100000000L &&
                    (third.isBlank() || third.trim() in setOf("subscription","product","digital_product","booking","wallet_topup","membership","donation","invoice","custom")) &&
                    (third.trim() !in setOf("subscription","membership") || (fourth.toIntOrNull() ?: 0) in 1..3660),
                    modifier = Modifier.fillMaxWidth()) { Text("Create offer and checkout link") }
                OutlinedTextField(fifth, { fifth = it }, Modifier.fillMaxWidth(), label = { Text("Offer ID to disable") }, singleLine = true)
                OutlinedButton(onClick = { merchantResourcePathSegment(fifth)?.let { onAction("/api/v1/offers/$it/disable", "POST", JSONObject()) } },
                    enabled = merchantResourcePathSegment(fifth) != null, modifier = Modifier.fillMaxWidth()) { Text("Disable offer and linked checkout") }
                Text("Creation uses the authenticated merchant's own offer catalogue and payment link. Subscription and membership offers require duration days.")
            }
            "billing-subscriptions" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Active subscription ID to cancel") }, singleLine = true)
                OutlinedButton(onClick = { merchantResourcePathSegment(first)?.let { onAction("/api/v1/subscriptions/$it/cancel", "POST", JSONObject()) } },
                    enabled = merchantResourcePathSegment(first) != null, modifier = Modifier.fillMaxWidth()) { Text("Cancel subscription") }
                Text("Cancellation affects only the selected merchant-owned subscription. No money is moved.")
            }
            "orders" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Order reference") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Amount in paise") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Currency (INR)") }, singleLine = true)
                OutlinedTextField(fourth, { fourth = it }, Modifier.fillMaxWidth(), label = { Text("Description (optional)") }, singleLine = true)
                Button(onClick = {
                    val amount = second.trim().toLongOrNull() ?: 0L
                    val body = JSONObject().put("order_number", first.trim())
                        .put("amount_minor", amount).put("currency", third.trim().ifBlank { "INR" }.uppercase())
                    if (fourth.isNotBlank()) body.put("description", fourth.trim())
                    onAction("/api/v1/orders", "POST", body)
                }, enabled = first.isNotBlank() && (second.toLongOrNull() ?: 0L) >= 100L &&
                    (third.isBlank() || third.trim().matches(Regex("[A-Za-z]{3}"))),
                    modifier = Modifier.fillMaxWidth()) { Text("Create merchant order") }
            }
            "payment-links" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Payment link title") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Amount in paise") }, singleLine = true)
                Button(onClick = {
                    onAction("/api/v1/payment-links", "POST",
                        JSONObject().put("title", first.trim()).put("amount_minor", second.trim().toLongOrNull() ?: 0L).put("currency", "INR"))
                }, enabled = first.trim().length in 2..120 && (second.toLongOrNull() ?: 0L) in 100L..100000000L,
                    modifier = Modifier.fillMaxWidth()) { Text("Create payment link") }
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Payment link ID to disable") }, singleLine = true)
                OutlinedButton(onClick = { merchantResourcePathSegment(third)?.let { onAction("/api/v1/payment-links/$it/disable", "POST", JSONObject()) } },
                    enabled = merchantResourcePathSegment(third) != null, modifier = Modifier.fillMaxWidth()) { Text("Disable payment link") }
            }
            "payment-verification" -> {
                Text("Merchant-side UPI confirmation is a separate attestation flow, not bank verification. Use only after personally seeing the exact credit in your bank/UPI app.")
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Direct UPI payment attempt ID") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Merchant reference (unique)") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Exact credited amount in paise") }, singleLine = true)
                OutlinedTextField(fourth, { fourth = it }, Modifier.fillMaxWidth(), label = { Text("Credit time (ISO 8601)") }, singleLine = true)
                OutlinedTextField(fifth, { fifth = it }, Modifier.fillMaxWidth(), label = { Text("Type CONFIRM after checking your bank app") }, singleLine = true)
                Button(onClick = {
                    onAction("/api/v1/payment-attempts/${first.trim()}/confirm-direct-upi", "POST",
                        JSONObject().put("merchant_attests_received_credit", true).put("merchant_reference", second.trim())
                            .put("credited_amount_minor", third.trim().toLongOrNull() ?: 0L).put("credited_at", fourth.trim()))
                }, enabled = first.trim().matches(Regex("(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")) &&
                    second.trim().length in 4..120 && (third.toLongOrNull() ?: 0L) > 0L &&
                    runCatching { java.time.Instant.parse(fourth.trim()) }.isSuccess && fifth.trim() == "CONFIRM",
                    modifier = Modifier.fillMaxWidth()) { Text("Record merchant-observed UPI credit") }
                Text("Merchant attestation only: bank_verified remains false, order remains awaiting payment, and no automatic fulfilment is triggered.")
            }
            "refund-workflows" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Verified transaction ID") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Reason for full refund request") }, minLines = 2)
                Button(onClick = {
                    onAction("/api/v1/refunds", "POST", JSONObject().put("transaction_id", first.trim()).put("reason", second.trim()))
                }, enabled = first.isNotBlank() && second.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
                    Text("Submit refund request")
                }
                Text("This creates a request only. It does not move money or mark a refund settled.")
            }
            "collection-config" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Maximum unique-paise offset (1–9)") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Unique paise: enabled / disabled") }, singleLine = true)
                Button(onClick = {
                    val offset = first.trim().toIntOrNull() ?: 3
                    onAction("/api/v1/merchant/checkout-preferences", "POST",
                        JSONObject().put("unique_paise_enabled", second.equals("enabled", true)).put("max_offset_paise", offset))
                }, enabled = (first.toIntOrNull() ?: 0) in 1..9 &&
                    (second.equals("enabled", true) || second.equals("disabled", true)),
                    modifier = Modifier.fillMaxWidth()) { Text("Save checkout preferences") }
                Text("This configures checkout display preferences only. It does not verify payments or activate a provider.")
            }
            "merchant-profile", "merchant-payment-methods" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Personal UPI ID (VPA)") }, singleLine = true)
                Button(onClick = {
                    onAction("/api/v1/merchant/upi", "POST",
                        JSONObject().put("upi_id", first.trim()).put("account_type", "personal"))
                }, enabled = first.trim().matches(Regex("^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$")),
                    modifier = Modifier.fillMaxWidth()) { Text("Save personal UPI profile") }
                Text("Saving a changed UPI ID resets ownership verification. Personal UPI remains private/testing-only; this does not enable public collection.")
            }
            "upi-collection", "qr-upi-intent" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Existing order ID") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Unique idempotency key (8–128 chars)") }, singleLine = true)
                Button(onClick = {
                    onAction("/api/v1/payment-attempts", "POST",
                        JSONObject().put("order_id", first.trim()).put("idempotency_key", second.trim()))
                }, enabled = first.trim().matches(Regex("(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")) &&
                    second.trim().matches(Regex("^[A-Za-z0-9._:-]{8,128}$")),
                    modifier = Modifier.fillMaxWidth()) { Text("Create payment attempt and UPI intent") }
                Text("Requires an existing unpaid order and an approved business UPI profile or an active supported live provider. A UPI intent only starts a transfer; it never confirms payment. Personal UPI profiles remain private/testing-only.")
            }
            "merchant-integrations" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Supported provider code") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Provider credentials JSON (sent over HTTPS)") }, minLines = 3)
                Button(onClick = {
                    val credentials = try { JSONObject(second) } catch (_: Exception) { JSONObject() }
                    onAction("/api/v1/merchant/provider-connections", "POST",
                        JSONObject().put("provider_code", first.trim()).put("credentials", credentials))
                }, enabled = first.trim().matches(Regex("^[a-z0-9_-]{2,40}$")) && second.trim().length in 8..12000,
                    modifier = Modifier.fillMaxWidth()) { Text("Submit provider connection for review") }
                Text("Credentials are sent directly to the authenticated Worker over HTTPS and encrypted at rest. Connection stays pending review and cannot process live checkout. Never enter a personal bank password or UPI PIN.")
            }
            "webhook-management" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("HTTPS webhook URL") }, singleLine = true)
                OutlinedTextField(second, { second = it }, Modifier.fillMaxWidth(), label = { Text("Event types (comma separated)") }, singleLine = true)
                Button(onClick = {
                    onAction("/api/v1/webhooks", "POST",
                        JSONObject().put("url", first.trim()).put("events", second.split(",").map { it.trim() }.filter { it.isNotBlank() }))
                }, enabled = first.startsWith("https://") && second.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
                    Text("Register webhook endpoint")
                }
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Endpoint ID to disable") }, singleLine = true)
                OutlinedButton(onClick = { merchantResourcePathSegment(third)?.let { onAction("/api/v1/webhooks/$it/disable", "POST", JSONObject()) } },
                    enabled = merchantResourcePathSegment(third) != null, modifier = Modifier.fillMaxWidth()) { Text("Disable webhook endpoint") }
            }
            "webhook-delivery" -> {
                Text("Failed delivery retry is available only for a delivery record that belongs to this merchant and whose endpoint remains enabled.")
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("Delivery ID") }, singleLine = true)
                OutlinedButton(onClick = { merchantResourcePathSegment(first)?.let { onAction("/api/v1/webhook-deliveries/$it/retry", "POST", JSONObject()) } },
                    enabled = merchantResourcePathSegment(first) != null, modifier = Modifier.fillMaxWidth()) { Text("Retry delivery") }
            }
            "api-management", "developer-workspace" -> {
                OutlinedTextField(first, { first = it }, Modifier.fillMaxWidth(), label = { Text("New API key label") }, singleLine = true)
                Button(onClick = { onAction("/api/v1/api-keys", "POST", JSONObject().put("label", first.trim())) },
                    enabled = first.trim().length in 2..80, modifier = Modifier.fillMaxWidth()) { Text("Create merchant API key") }
                Text("The new key is shown once by the API response. Store it securely; it cannot be recovered later.")
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("API key ID to revoke") }, singleLine = true)
                OutlinedButton(onClick = { merchantResourcePathSegment(third)?.let { onAction("/api/v1/api-keys/$it/revoke", "POST", JSONObject()) } },
                    enabled = merchantResourcePathSegment(third) != null, modifier = Modifier.fillMaxWidth()) { Text("Revoke merchant API key") }
                Text("Do not revoke the key currently used by this app unless another key is ready.")
            }
            else -> Text("This module is connected to the authenticated merchant API in read mode.")
        }
    }
}
