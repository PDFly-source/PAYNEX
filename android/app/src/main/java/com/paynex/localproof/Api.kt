package com.paynex.localproof

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

object Api {
    private fun request(base: String, path: String, method: String, apiKey: String, body: String): String {
        require(base.startsWith("https://",true)) { "HTTPS Worker URL required" }
        val url=URL(base.trimEnd('/')+path)
        val connection=(url.openConnection() as HttpURLConnection).apply {
            requestMethod=method; connectTimeout=12000; readTimeout=12000
            setRequestProperty("Accept","application/json")
            if(apiKey.isNotBlank()) setRequestProperty("Authorization","Bearer $apiKey")
            if(method!="GET") { doOutput=true; setRequestProperty("Content-Type","application/json"); outputStream.use { it.write(body.toByteArray()) } }
        }
        val code=connection.responseCode
        val stream=if(code in 200..299) connection.inputStream else connection.errorStream
        val result=stream?.bufferedReader()?.use { it.readText() } ?: ""
        connection.disconnect()
        if(code !in 200..299) throw IllegalStateException("PAYNEX API HTTP $code: $result")
        return result
    }
    fun enroll(base:String,apiKey:String):String {
        val body=JSONObject().put("label",android.os.Build.MANUFACTURER+" "+android.os.Build.MODEL)
            .put("public_key_jwk",DeviceCrypto.publicJwk()).toString()
        return request(base,"/api/v1/localproof/devices","POST",apiKey,body)
    }
    fun devices(base:String,apiKey:String):String = request(base,"/api/v1/localproof/devices","GET",apiKey,"")
    fun send(base:String,deviceId:String,event:JSONObject) {
        require(base.startsWith("https://",true)) { "HTTPS Worker URL required" }
        val raw=event.toString()
        val timestamp=System.currentTimeMillis().toString()
        val nonce=Base64Url.randomNonce()
        val signature=DeviceCrypto.sign("$timestamp.$nonce.$raw")
        val connection=(URL(base.trimEnd('/')+"/api/v1/localproof/events").openConnection() as HttpURLConnection).apply {
            requestMethod="POST"; connectTimeout=12000; readTimeout=12000; doOutput=true
            setRequestProperty("Content-Type","application/json")
            setRequestProperty("X-LocalProof-Device",deviceId)
            setRequestProperty("X-LocalProof-Timestamp",timestamp)
            setRequestProperty("X-LocalProof-Nonce",nonce)
            setRequestProperty("X-LocalProof-Signature",signature)
            outputStream.use { it.write(raw.toByteArray()) }
        }
        val code=connection.responseCode
        val stream=if(code in 200..299) connection.inputStream else connection.errorStream
        val result=stream?.bufferedReader()?.use { it.readText() } ?: ""
        connection.disconnect()
        if (code == 409) {
            // A prior attempt may have reached the server before the app lost its
            // response. Treat the server's event_uuid duplicate as an idempotent ACK
            // so the durable queue can advance; nonce/replay conflicts are not ACKs.
            val duplicate = try { JSONObject(result).optBoolean("duplicate", false) } catch (_: Exception) { false }
            if (duplicate) return
        }
        if(code !in 200..299) throw IllegalStateException("Observation rejected: HTTP $code $result")
    }
}
object Base64Url {
    fun randomNonce():String {
        val bytes=ByteArray(24); java.security.SecureRandom().nextBytes(bytes)
        return android.util.Base64.encodeToString(bytes,android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING)
    }
}
