package com.paynex.owner.data

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/** Owner session issued by the Worker. Access tokens stay in memory only. */
data class OwnerSession(
    val accessToken: String,
    val refreshToken: String,
    val ownerEmail: String,
    val authMethod: String,
    val sessionId: String,
    val accessExpiresAtMs: Long,
)

class ApiException(val status: Int, val code: String, override val message: String) : Exception(message)

/**
 * Thin, explicit client for the Worker contracts the workspace depends on.
 *
 * Only endpoints that exist in `worker/src` are called:
 *  - POST /api/native/owner/google-nonce
 *  - POST /api/native/owner/google-login
 *  - POST /api/native/owner/admin-key-login
 *  - POST /api/native/owner/refresh
 *  - POST /api/native/owner/logout
 *  - GET  /api/native/owner/session
 *  - GET  /api/admin/… and /api/v1/… with a bearer token
 */
class PaynexRepository(context: Context) {

    private val store = NativeTokenStore(context)

    @Volatile
    private var session: OwnerSession? = null

    fun currentSession(): OwnerSession? = session

    fun storedRefreshToken(): String? = store.read()

    /** Base Worker URL. Overridable from Settings for staging; production is the default. */
    var baseUrl: String = DEFAULT_BASE_URL

    private fun connection(path: String, method: String, bearer: String?): HttpURLConnection {
        val url = URL(if (path.startsWith("http")) path else baseUrl.trimEnd('/') + path)
        val conn = url.openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = TimeUnit.SECONDS.toMillis(20).toInt()
        conn.readTimeout = TimeUnit.SECONDS.toMillis(30).toInt()
        conn.setRequestProperty("Accept", "application/json")
        conn.setRequestProperty("Content-Type", "application/json")
        conn.setRequestProperty("User-Agent", "PAYNEX-Owner-Android")
        if (!bearer.isNullOrBlank()) conn.setRequestProperty("Authorization", "Bearer $bearer")
        if (method != "GET") conn.doOutput = true
        return conn
    }

    private fun execute(conn: HttpURLConnection, body: JSONObject?): JSONObject {
        try {
            if (body != null) conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() }.orEmpty()
            val json = if (text.isBlank()) JSONObject() else runCatching { JSONObject(text) }.getOrElse { JSONObject().put("raw", text) }
            if (status !in 200..299) {
                throw ApiException(
                    status,
                    json.optString("error", "http_$status"),
                    json.optString("message", json.optString("error", "Request failed ($status)")),
                )
            }
            return json
        } finally {
            conn.disconnect()
        }
    }

    private fun sessionFrom(json: JSONObject, email: String, method: String): OwnerSession {
        val access = json.optString("access_token")
        val refresh = json.optString("refresh_token")
        val expiresIn = json.optLong("access_expires_in", 900L)
        val created = OwnerSession(
            accessToken = access,
            refreshToken = refresh,
            ownerEmail = email,
            authMethod = method,
            sessionId = json.optString("session_id"),
            accessExpiresAtMs = System.currentTimeMillis() + expiresIn * 1000L,
        )
        session = created
        store.save(refresh)
        return created
    }

    fun googleNonce(): String = execute(connection("/api/native/owner/google-nonce", "POST", null), JSONObject())
        .optString("nonce")

    fun googleLogin(idToken: String, nonce: String): OwnerSession {
        val body = JSONObject().put("id_token", idToken).put("nonce", nonce)
        val json = execute(connection("/api/native/owner/google-login", "POST", null), body)
        return sessionFrom(json, json.optString("owner_email", ""), "google")
    }

    fun adminKeyLogin(adminKey: String): OwnerSession {
        val body = JSONObject().put("admin_key", adminKey)
        val json = execute(connection("/api/native/owner/admin-key-login", "POST", null), body)
        return sessionFrom(json, json.optString("owner_email", ""), "admin_key")
    }

    fun refresh(): OwnerSession? {
        val token = session?.refreshToken ?: store.read() ?: return null
        val json = runCatching {
            execute(connection("/api/native/owner/refresh", "POST", null), JSONObject().put("refresh_token", token))
        }.getOrNull() ?: return null
        val email = session?.ownerEmail.orEmpty()
        val method = session?.authMethod ?: "refresh"
        return sessionFrom(json, json.optString("owner_email", email), method)
    }

    fun logout() {
        val token = session?.refreshToken ?: store.read()
        if (!token.isNullOrBlank()) {
            runCatching { execute(connection("/api/native/owner/logout", "POST", null), JSONObject().put("refresh_token", token)) }
        }
        clearLocal()
    }

    fun clearLocal() {
        session = null
        store.clear()
    }

    /** Unauthenticated GET for public configuration (e.g. /api/config). */
    fun publicGet(path: String): JSONObject = execute(connection(path, "GET", null), null)

    fun sessionInfo(): JSONObject {
        val token = session?.accessToken ?: throw ApiException(401, "no_session", "Sign in to continue")
        return execute(connection("/api/native/owner/session", "GET", token), null)
    }

    /** Authenticated GET with one transparent refresh attempt on 401. */
    fun get(path: String): JSONObject {
        var active = session ?: throw ApiException(401, "no_session", "Sign in to continue")
        if (System.currentTimeMillis() >= active.accessExpiresAtMs) {
            active = refresh() ?: run { clearLocal(); throw ApiException(401, "session_expired", "Session expired. Sign in again.") }
        }
        return try {
            execute(connection(path, "GET", active.accessToken), null)
        } catch (error: ApiException) {
            if (error.status != 401) throw error
            val renewed = refresh() ?: run { clearLocal(); throw ApiException(401, "session_expired", "Session expired. Sign in again.") }
            execute(connection(path, "GET", renewed.accessToken), null)
        }
    }

    /** Merchant-scoped call using a merchant API key supplied by the operator. */
    fun merchantGet(path: String, merchantKey: String): JSONObject =
        execute(connection(path, "GET", merchantKey), null)

    fun merchantPost(path: String, merchantKey: String, body: JSONObject): JSONObject =
        execute(connection(path, "POST", merchantKey), body)

    companion object {
        const val DEFAULT_BASE_URL = "https://paynex-api.sbn50088.workers.dev"
    }
}
