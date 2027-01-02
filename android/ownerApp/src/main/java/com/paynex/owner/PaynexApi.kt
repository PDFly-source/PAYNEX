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
    ): JSONObject {
        val (code, parsed) = callRaw(base, path, method, accessToken, idempotencyKey, body)
        if (code !in 200..299) {
            val errCode = OwnerCore.cleanNullableString(parsed.optString("code", "")).ifBlank { null }
            val errMsg = OwnerCore.cleanNullableString(parsed.optString("error", ""))
                .ifBlank { "Request failed" }
            throw PaynexHttpException(code, errCode, OwnerCore.friendlyApiError(code, errCode, errMsg))
        }
        return parsed
    }

    /** Status + body without throwing (verification review outcomes). */
    suspend fun callRaw(
        base: String,
        path: String,
        method: String,
        accessToken: String? = null,
        idempotencyKey: String? = null,
        body: JSONObject? = null
    ): Pair<Int, JSONObject> = withContext(Dispatchers.IO) {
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
            code to parsed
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
        expiryMinutes: Int,
        mode: String = "live"
    ) = call(
        base, "/api/v1/owner/orders", "POST",
        accessToken = accessToken,
        idempotencyKey = idempotencyKey,
        body = JSONObject().put("amount_minor", amountMinor).put("note", note ?: "")
            .put("expiry_minutes", expiryMinutes).put("mode", mode)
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

    // ---- Stage 1.5 owner APIs ----
    // worker/MASTER-API.md had not landed when this client was written, so
    // these use sensible /api/v1/owner/* routes (documented in the handoff).
    // Callers treat 404 as "endpoint not deployed yet" and fall back to
    // on-device storage with an honest message — never a fake success.

    /** Generic owner call for the Developer API playground + new endpoints. */
    suspend fun ownerCall(
        base: String,
        accessToken: String,
        method: String,
        path: String,
        body: JSONObject? = null,
        idempotencyKey: String? = null
    ): JSONObject {
        require(path.startsWith("/api/")) { "Playground path must start with /api/" }
        return call(base, path, method.uppercase(), accessToken = accessToken,
            idempotencyKey = idempotencyKey, body = body)
    }

    /** Health ping with latency. Tries /health, falls back to /api/config. */
    suspend fun pingHealth(base: String): Pair<Long, JSONObject> {
        val started = System.currentTimeMillis()
        return try {
            val res = call(base, "/health", "GET")
            (System.currentTimeMillis() - started) to res
        } catch (_: Exception) {
            val res = call(base, "/api/config", "GET")
            (System.currentTimeMillis() - started) to res
        }
    }

    suspend fun postCollectionPause(base: String, accessToken: String, paused: Boolean) =
        call(base, "/api/v1/owner/collection/pause", "POST", accessToken = accessToken,
            body = JSONObject().put("paused", paused))

    suspend fun patchProfileExtras(base: String, accessToken: String, extras: JSONObject) =
        call(base, "/api/v1/owner/profile", "PATCH", accessToken = accessToken, body = extras)

    suspend fun postVerifyUtr(base: String, accessToken: String, utr: String) =
        call(base, "/api/v1/owner/verify-utr", "POST", accessToken = accessToken,
            body = JSONObject().put("utr", utr.trim()))

    // ---- Screenshot/UTR verification + Merchant Intent Mode ----
    suspend fun getMasterSettings(base: String, token: String) =
        ownerCall(base, token, "GET", "/api/v1/owner/settings")

    suspend fun patchMasterSettings(base: String, token: String, body: JSONObject) =
        ownerCall(base, token, "PATCH", "/api/v1/owner/settings", body)

    /** Returns status+body: review outcomes are 201/202/409/422, not errors. */
    suspend fun postVerifyPayment(base: String, token: String, body: JSONObject) =
        callRaw(base, "/api/v1/owner/verify-payment", "POST", accessToken = token, body = body)

    suspend fun getVerifications(base: String, token: String) =
        ownerCall(base, token, "GET", "/api/v1/owner/verifications")

    suspend fun postOrderScreenshot(
        base: String, token: String, orderId: String, body: JSONObject
    ) = callRaw(base,
        "/api/v1/owner/orders/" + URLEncoder.encode(orderId, "UTF-8") + "/screenshot",
        "POST", accessToken = token, body = body)

    suspend fun getMerchantIntent(base: String, token: String) =
        ownerCall(base, token, "GET", "/api/v1/owner/merchant-intent")

    suspend fun postMerchantIntentTest(base: String, token: String, amountMinor: Long = 100) =
        ownerCall(base, token, "POST", "/api/v1/owner/merchant-intent/test",
            JSONObject().put("amount_minor", amountMinor))

    suspend fun postMerchantIntentTestResult(
        base: String, token: String, status: String,
        appPackage: String = "", appLabel: String = "",
        collectionMode: String = "personal_qr"
    ) = ownerCall(base, token, "POST", "/api/v1/owner/merchant-intent/test-result",
        JSONObject().put("status", status)
            .put("app_package", appPackage).put("app_label", appLabel)
            .put("amount_minor", 100).put("collection_mode", collectionMode))

    suspend fun postMerchantQrImport(base: String, token: String, payload: String) =
        ownerCall(base, token, "POST", "/api/v1/owner/merchant-intent/import-qr",
            JSONObject().put("payload", payload))

    suspend fun getIntentTests(base: String, token: String) =
        ownerCall(base, token, "GET", "/api/v1/owner/intent-tests")

    /** Raw stored-screenshot bytes for on-device OCR review. */
    suspend fun getScreenshotBytes(base: String, token: String, screenshotId: String): ByteArray =
        withContext(Dispatchers.IO) {
            val hostError = OwnerCore.validateHttpsBase(base)
            require(hostError == null) { hostError ?: "Invalid Worker URL" }
            val connection = (URL(
                base.trimEnd('/') + "/api/v1/owner/screenshots/" +
                    URLEncoder.encode(screenshotId, "UTF-8") + "/content"
            ).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 15000
                readTimeout = 30000
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("X-Paynex-Device", "android-compose")
            }
            try {
                val code = connection.responseCode
                if (code !in 200..299) {
                    throw PaynexHttpException(code, null, "Screenshot download failed ($code)")
                }
                connection.inputStream.use { it.readBytes() }
            } finally {
                connection.disconnect()
            }
        }

    suspend fun postExtendOrder(base: String, accessToken: String, orderId: String, minutes: Int) =
        call(base, "/api/v1/owner/orders/${pathSegment(orderId)}/extend", "POST", accessToken = accessToken,
            body = JSONObject().put("minutes", minutes))

    suspend fun postDisputeNote(base: String, accessToken: String, orderId: String, note: String) =
        call(base, "/api/v1/owner/orders/${pathSegment(orderId)}/dispute", "POST", accessToken = accessToken,
            body = JSONObject().put("note", note.trim()))

    suspend fun postArchiveOrder(base: String, accessToken: String, orderId: String, archived: Boolean) =
        call(base, "/api/v1/owner/orders/${pathSegment(orderId)}/archive", "POST", accessToken = accessToken,
            body = JSONObject().put("archived", archived))

    suspend fun postAcceptFlag(base: String, accessToken: String, orderId: String, flag: String) =
        call(base, "/api/v1/owner/orders/${pathSegment(orderId)}/accept-flag", "POST", accessToken = accessToken,
            body = JSONObject().put("flag", flag))

    suspend fun getUnmatched(base: String, accessToken: String) =
        call(base, "/api/v1/owner/unmatched", "GET", accessToken = accessToken)

    suspend fun postUnmatchedMatch(base: String, accessToken: String, unmatchedId: String, orderId: String) =
        call(base, "/api/v1/owner/unmatched/${pathSegment(unmatchedId)}/match", "POST", accessToken = accessToken,
            body = JSONObject().put("order_id", orderId))

    suspend fun postUnmatchedDismiss(base: String, accessToken: String, unmatchedId: String) =
        call(base, "/api/v1/owner/unmatched/${pathSegment(unmatchedId)}/dismiss", "POST", accessToken = accessToken,
            body = JSONObject())

    suspend fun getCustomers(base: String, accessToken: String) =
        call(base, "/api/v1/owner/customers", "GET", accessToken = accessToken)

    suspend fun postCustomerFlag(base: String, accessToken: String, customerKey: String, vip: Boolean?, blocked: Boolean?) =
        call(base, "/api/v1/owner/customers/${pathSegment(customerKey)}/flags", "POST", accessToken = accessToken,
            body = JSONObject().apply {
                if (vip != null) put("vip", vip)
                if (blocked != null) put("blocked", blocked)
            })

    suspend fun postLedgerEntry(base: String, accessToken: String, body: JSONObject) =
        call(base, "/api/v1/owner/ledger/entries", "POST", accessToken = accessToken, body = body)

    suspend fun patchLedgerEntry(base: String, accessToken: String, entryId: String, body: JSONObject) =
        call(base, "/api/v1/owner/ledger/entries/${pathSegment(entryId)}", "PATCH", accessToken = accessToken, body = body)

    suspend fun deletePaymentLink(base: String, accessToken: String, linkId: String) =
        call(base, "/api/v1/owner/payment-links/${pathSegment(linkId)}", "DELETE", accessToken = accessToken)

    suspend fun patchPaymentLink(base: String, accessToken: String, linkId: String, body: JSONObject) =
        call(base, "/api/v1/owner/payment-links/${pathSegment(linkId)}", "PATCH", accessToken = accessToken, body = body)

    suspend fun getDevices(base: String, accessToken: String) =
        call(base, "/api/v1/owner/devices", "GET", accessToken = accessToken)

    suspend fun deleteDevice(base: String, accessToken: String, deviceId: String) =
        call(base, "/api/v1/owner/devices/${pathSegment(deviceId)}", "DELETE", accessToken = accessToken)

    suspend fun getWebhookLogs(base: String, accessToken: String) =
        call(base, "/api/v1/owner/gateway/webhook-logs", "GET", accessToken = accessToken)

    suspend fun postWebhookLogRetry(base: String, accessToken: String, logId: String) =
        call(base, "/api/v1/owner/gateway/webhook-logs/${pathSegment(logId)}/retry", "POST",
            accessToken = accessToken, body = JSONObject())

    suspend fun getIdempotencyKeys(base: String, accessToken: String) =
        call(base, "/api/v1/owner/developer/idempotency", "GET", accessToken = accessToken)

    suspend fun postLocalProofEvidence(base: String, accessToken: String, body: JSONObject) =
        call(base, "/api/v1/owner/local-proof/evidence", "POST", accessToken = accessToken, body = body)

    suspend fun getLocalProofStatus(base: String, accessToken: String) =
        call(base, "/api/v1/owner/local-proof/status", "GET", accessToken = accessToken)

    /** Self-heal: link open unmatched credits to live exact-amount orders. */
    suspend fun postLocalProofReconcile(base: String, accessToken: String) =
        call(base, "/api/v1/owner/local-proof/reconcile", "POST",
            accessToken = accessToken, body = JSONObject())

    suspend fun postTelegramNotify(base: String, accessToken: String, body: JSONObject) =
        call(base, "/api/v1/owner/telegram/notify", "POST", accessToken = accessToken, body = body)

    suspend fun postSandbox(base: String, accessToken: String, enabled: Boolean) =
        call(base, "/api/v1/owner/sandbox", "POST", accessToken = accessToken,
            body = JSONObject().put("enabled", enabled))
}
