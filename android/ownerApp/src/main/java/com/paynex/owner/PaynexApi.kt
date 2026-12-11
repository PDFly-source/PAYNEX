package com.paynex.owner

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object PaynexApi {
    private fun call(
        base: String,
        path: String,
        method: String,
        credentialHeader: Pair<String, String>?,
        body: JSONObject?
    ): JSONObject {
        require(base.startsWith("https://", true)) { "HTTPS Worker URL required" }
        val connection = URL(base.trimEnd('/') + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            credentialHeader?.let { connection.setRequestProperty(it.first, it.second) }
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else connection.errorStream
            val raw = stream?.bufferedReader()?.use { it.readText() } ?: "{}"
            if (code !in 200..299) {
                val safe = try { JSONObject(raw).optString("error", "Request failed") } catch (_: Exception) { "Request failed" }
                throw PaynexHttpException(code, safe)
            }
            return JSONObject(raw)
        } finally {
            connection.disconnect()
        }
    }

    fun request(base: String, path: String, method: String = "GET", key: String, body: JSONObject? = null) =
        call(base, path, method, "x-api-key" to key, body)

    fun ownerRequest(base: String, path: String, method: String = "GET", token: String, body: JSONObject? = null) =
        call(base, path, method, "Authorization" to "Bearer $token", body)

    fun publicRequest(base: String, path: String, method: String = "GET", body: JSONObject? = null) =
        call(base, path, method, null, body)
}

class PaynexHttpException(val statusCode: Int, message: String) : IllegalStateException(message)
