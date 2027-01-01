package com.paynex.owner

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

class PaynexHttpException(val statusCode: Int, val errorCode: String?, message: String) : IllegalStateException(message)

object PaynexApi {
    private suspend fun call(
        base: String,
        path: String,
        method: String,
        accessToken: String? = null,
        idempotencyKey: String? = null,
        body: JSONObject? = null
    ): JSONObject = withContext(Dispatchers.IO) {
        val hostError = OwnerCore.validateHttpsBase(base)
        require(hostError == null) { hostError ?: "Invalid Worker URL" }
        val connection = (URL(base.trimEnd('/') + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15000
            readTimeout = 15000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Cache-Control", "no-store")
            setRequestProperty("X-Paynex-Device", "android-compose")
            if (!accessToken.isNullOrBlank()) setRequestProperty("Authorization", "Bearer $accessToken")
            if (!idempotencyKey.isNullOrBlank()) setRequestProperty("Idempotency-Key", idempotencyKey)
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
                outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
        }
        try {
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val raw = stream?.bufferedReader()?.use { it.readText() } ?: "{}"
            val parsed = try { JSONObject(raw) } catch (_: Exception) { JSONObject() }
            if (code !in 200..299) {
                val errCode = OwnerCore.cleanNullableString(parsed.optString("code", "")).ifBlank { null }
                val errMsg = OwnerCore.cleanNullableString(parsed.optString("error", ""))
                    .ifBlank { "Request failed" }
                throw PaynexHttpException(code, errCode, OwnerCore.friendlyApiError(code, errCode, errMsg))
            }
            parsed
        } finally {
            connection.disconnect()
        }
    }

    suspend fun getPublicConfig(base: String) = call(base, "/api/config", "GET")

    suspend fun postGoogleNonce(base: String) = call(base, "/api/native/owner/nonce", "POST")

    suspend fun postGoogleLogin(base: String, idToken: String, nonce: String) = call(
        base, "/api/native/owner/google", "POST",
        body = JSONObject().put("id_token", idToken).put("nonce", nonce)
    )

    suspend fun postAdminKeyLogin(base: String, key: String) = call(
        base, "/api/native/owner/admin-key", "POST",
        body = JSONObject().put("key", key.trim())
    )

    suspend fun postRefresh(base: String, refreshToken: String) = call(
        base, "/api/native/owner/refresh", "POST",
        body = JSONObject().put("refresh_token", refreshToken)
    )

    suspend fun postLogout(base: String, refreshToken: String, accessToken: String?) = call(
        base, "/api/native/owner/logout", "POST",
        accessToken = accessToken,
        body = if (refreshToken.isNotBlank()) JSONObject().put("refresh_token", refreshToken) else JSONObject()
    )

    suspend fun getMe(base: String, accessToken: String) =
        call(base, "/api/native/owner/me", "GET", accessToken = accessToken)

    suspend fun getOwnerProfile(base: String, accessToken: String) =
        call(base, "/api/v1/owner/profile", "GET", accessToken = accessToken)

    suspend fun patchOwnerProfile(base: String, accessToken: String, upiId: String, payeeName: String, collectionEnabled: Boolean) = call(
        base, "/api/v1/owner/profile", "PATCH", accessToken = accessToken,
        body = JSONObject().put("upi_id", upiId.trim()).put("payee_name", payeeName.trim()).put("collection_enabled", collectionEnabled)
    )

    suspend fun getDashboardStats(base: String, accessToken: String) =
        call(base, "/api/v1/owner/dashboard/stats", "GET", accessToken = accessToken)

    suspend fun getDashboardTimeseries(base: String, accessToken: String, days: Int = 7) =
        call(base, "/api/v1/owner/dashboard/timeseries?days=$days", "GET", accessToken = accessToken)

    suspend fun createOrder(
        base: String,
        accessToken: String,
        idempotencyKey: String,
        amountMinor: Long,
        note: String?,
        expiryMinutes: Int
    ) = call(
        base, "/api/v1/owner/orders", "POST",
        accessToken = accessToken,
        idempotencyKey = idempotencyKey,
        body = JSONObject().put("amount_minor", amountMinor).put("note", note ?: "").put("expiry_minutes", expiryMinutes)
    )

    suspend fun listOrders(base: String, accessToken: String, status: String? = null): JSONObject {
        val q = if (status.isNullOrBlank() || status == "all") "" else "?status=$status"
        return call(base, "/api/v1/owner/orders$q", "GET", accessToken = accessToken)
    }

    suspend fun getOrder(base: String, accessToken: String, orderId: String) =
        call(base, "/api/v1/owner/orders/$orderId", "GET", accessToken = accessToken)

    suspend fun cancelOrder(base: String, accessToken: String, orderId: String) =
        call(base, "/api/v1/owner/orders/$orderId/cancel", "POST", accessToken = accessToken, body = JSONObject())

    suspend fun confirmOrder(base: String, accessToken: String, orderId: String, attestation: Boolean, utr: String?) = call(
        base, "/api/v1/owner/orders/$orderId/confirm", "POST",
        accessToken = accessToken,
        body = JSONObject().put("attestation", attestation).apply { if (!utr.isNullOrBlank()) put("utr", utr.trim()) }
    )

    suspend fun rejectOrder(base: String, accessToken: String, orderId: String, reason: String) = call(
        base, "/api/v1/owner/orders/$orderId/reject", "POST",
        accessToken = accessToken,
        body = JSONObject().put("reason", reason.ifBlank { "Rejected by owner" })
    )

    suspend fun createPaymentLink(
        base: String,
        accessToken: String,
        idempotencyKey: String,
        amountMinor: Long,
        label: String?,
        note: String?,
        expiryMinutes: Int?
    ) = call(
        base, "/api/v1/owner/payment-links", "POST",
        accessToken = accessToken,
        idempotencyKey = idempotencyKey,
        body = JSONObject().put("amount_minor", amountMinor)
            .put("label", label ?: "")
            .put("note", note ?: "")
            .apply { if (expiryMinutes != null) put("expiry_minutes", expiryMinutes) }
    )

    suspend fun listPaymentLinks(base: String, accessToken: String) =
        call(base, "/api/v1/owner/payment-links", "GET", accessToken = accessToken)

    suspend fun disablePaymentLink(base: String, accessToken: String, linkId: String) =
        call(base, "/api/v1/owner/payment-links/$linkId/disable", "POST", accessToken = accessToken, body = JSONObject())

    suspend fun getLedger(base: String, accessToken: String) =
        call(base, "/api/v1/owner/ledger", "GET", accessToken = accessToken)

    suspend fun getLedgerSummary(base: String, accessToken: String) =
        call(base, "/api/v1/owner/ledger/summary", "GET", accessToken = accessToken)

    // ---- Gateway (owner session only; merchant API keys never call these) ----

    private fun pathSegment(value: String): String =
        URLEncoder.encode(value.trim(), "UTF-8").replace("+", "%20")

    suspend fun listGatewayApps(base: String, accessToken: String) =
        call(base, "/api/v1/owner/gateway/apps", "GET", accessToken = accessToken)

    suspend fun createGatewayApp(
        base: String,
        accessToken: String,
        name: String,
        allowedOrigins: List<String>,
        returnUrls: List<String>
    ) = call(
        base, "/api/v1/owner/gateway/apps", "POST", accessToken = accessToken,
        body = JSONObject()
            .put("name", name.trim())
            .put("allowed_origins", JSONArray(allowedOrigins))
            .put("return_urls", JSONArray(returnUrls))
    )

    suspend fun listGatewayKeys(base: String, accessToken: String, appId: String) =
        call(base, "/api/v1/owner/gateway/apps/${pathSegment(appId)}/keys", "GET", accessToken = accessToken)

    suspend fun createGatewayKey(
        base: String,
        accessToken: String,
        appId: String,
        kind: String,
        mode: String
    ) = call(
        base, "/api/v1/owner/gateway/apps/${pathSegment(appId)}/keys", "POST", accessToken = accessToken,
        body = JSONObject().put("kind", kind).put("mode", mode)
    )

    suspend fun revokeGatewayKey(base: String, accessToken: String, keyId: String) =
        call(base, "/api/v1/owner/gateway/keys/${pathSegment(keyId)}/revoke", "POST", accessToken = accessToken, body = JSONObject())

    suspend fun rotateGatewayKey(base: String, accessToken: String, keyId: String) =
        call(base, "/api/v1/owner/gateway/keys/${pathSegment(keyId)}/rotate", "POST", accessToken = accessToken, body = JSONObject())

    suspend fun getGatewayWebhooks(base: String, accessToken: String, appId: String) =
        call(base, "/api/v1/owner/gateway/apps/${pathSegment(appId)}/webhook", "GET", accessToken = accessToken)

    suspend fun putGatewayWebhook(
        base: String,
        accessToken: String,
        appId: String,
        mode: String,
        url: String
    ) = call(
        base, "/api/v1/owner/gateway/apps/${pathSegment(appId)}/webhook", "PUT", accessToken = accessToken,
        body = JSONObject().put("mode", mode).put("url", url.trim())
    )

    suspend fun rotateGatewayWebhookSecret(base: String, accessToken: String, appId: String, mode: String) =
        call(
            base, "/api/v1/owner/gateway/apps/${pathSegment(appId)}/webhook/rotate", "POST",
            accessToken = accessToken,
            body = JSONObject().put("mode", mode)
        )
}
