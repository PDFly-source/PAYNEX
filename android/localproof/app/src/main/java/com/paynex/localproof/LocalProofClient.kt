package com.paynex.localproof

import android.content.Context
import android.util.Base64
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.util.UUID
import java.io.OutputStreamWriter
import java.security.interfaces.ECPublicKey

object LocalProofClient {
    private const val KEY_ALIAS = "paynex-localproof-p256"
    private fun prefs(c: Context) = c.getSharedPreferences("localproof", Context.MODE_PRIVATE)
    private fun connection(c: Context, path: String, method: String = "POST"): HttpURLConnection {
        val base = prefs(c).getString("base_url", "") ?: error("API URL missing")
        return (URL(base + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method; connectTimeout = 12000; readTimeout = 12000
            setRequestProperty("Accept", "application/json")
            doInput = true
        }
    }
    private fun request(c: Context, path: String, body: String, apiAuth: Boolean): JSONObject {
        val conn = connection(c, path)
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json")
        if (apiAuth) conn.setRequestProperty("x-api-key", prefs(c).getString("api_key", "") ?: "")
        OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val result = stream.bufferedReader().use { it.readText() }
        conn.disconnect()
        if (code !in 200..299) error("HTTP $code: $result")
        return JSONObject(result)
    }
    private fun keyPair(): ECPublicKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!ks.containsAlias(KEY_ALIAS)) {
            val generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore")
            generator.initialize(ECGenParameterSpec("secp256r1"))
            generator.generateKeyPair().also { /* key is persisted by AndroidKeyStore */ }
        }
        return ks.getCertificate(KEY_ALIAS)?.publicKey as? ECPublicKey
            ?: error("Keystore key missing; reinstall/reset app registration")
    }
    private fun ensureKey() {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (!ks.containsAlias(KEY_ALIAS)) {
            val generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore")
            val spec = android.security.keystore.KeyGenParameterSpec.Builder(
                KEY_ALIAS, android.security.keystore.KeyProperties.PURPOSE_SIGN or android.security.keystore.KeyProperties.PURPOSE_VERIFY
            ).setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(android.security.keystore.KeyProperties.DIGEST_SHA256).build()
            generator.initialize(spec); generator.generateKeyPair()
        }
    }
    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    private fun unsignedFixed(value: java.math.BigInteger): ByteArray {
        val raw = value.toByteArray()
        val stripped = if (raw.size > 32) raw.copyOfRange(raw.size - 32, raw.size) else raw
        return ByteArray(32 - stripped.size) + stripped
    }
    private fun derToRaw(der: ByteArray): ByteArray {
        var i = 2
        if (der[1].toInt() and 0x80 != 0) i = 2 + (der[1].toInt() and 0x7f)
        if (der[i++].toInt() != 0x02) error("Bad ECDSA signature")
        val rLen = der[i++].toInt() and 0xff; val r = der.copyOfRange(i, i + rLen); i += rLen
        if (der[i++].toInt() != 0x02) error("Bad ECDSA signature")
        val sLen = der[i++].toInt() and 0xff; val s = der.copyOfRange(i, i + sLen)
        fun fixed(v: ByteArray): ByteArray { val clean = if (v.size > 32) v.copyOfRange(v.size - 32, v.size) else v; return ByteArray(32-clean.size) + clean }
        return fixed(r) + fixed(s)
    }
    private fun sha256(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    fun register(c: Context) {
        ensureKey()
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val pub = ks.getCertificate(KEY_ALIAS).publicKey as ECPublicKey
        val jwk = JSONObject().put("kty","EC").put("crv","P-256")
            .put("x",b64(unsignedFixed(pub.w.affineX))).put("y",b64(unsignedFixed(pub.w.affineY)))
        val label = prefs(c).getString("label","Android device") ?: "Android device"
        val result = request(c,"/api/localproof/devices/enroll",JSONObject().put("label",label).put("public_key_jwk",jwk).toString(),true)
        prefs(c).edit().putString("device_id",result.getString("device_id")).apply()
    }
    fun submitObservation(c: Context, packageName: String, amountMinor: Long?, utr: String?, observedAt: Long) {
        val p = prefs(c); val deviceId = p.getString("device_id", null) ?: return
        val nonceResult = request(c,"/api/localproof/devices/$deviceId/nonce","{}",false)
        val nonce = nonceResult.getString("nonce")
        val eventId = UUID.randomUUID().toString()
        val timestamp = (System.currentTimeMillis()/1000L).toString()
        val observedIso = java.time.Instant.ofEpochMilli(observedAt).toString()
        val canonical = JSONObject().put("event_uuid",eventId).put("nonce",nonce)
            .put("source","android_notification_observation").put("source_package",packageName)
            .put("parser_version","1.0").put("amount_minor",amountMinor ?: JSONObject.NULL)
            .put("currency","INR").put("observed_at",observedIso).put("utr",utr ?: JSONObject.NULL)
        val payloadHash = sha256(canonical.toString())
        val signed = listOf("PAYNEX-LOCALPROOF-V1",deviceId,nonce,timestamp,eventId,payloadHash).joinToString("\n")
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val privateKey = ks.getKey(KEY_ALIAS,null) as java.security.PrivateKey
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(privateKey); signer.update(signed.toByteArray(Charsets.UTF_8))
        val signature = b64(derToRaw(signer.sign()))
        val body = JSONObject().put("event_uuid",eventId).put("nonce",nonce)
            .put("source_package",packageName).put("parser_version","1.0")
            .put("amount_minor",amountMinor ?: JSONObject.NULL).put("currency","INR")
            .put("observed_at",observedIso).put("utr",utr ?: JSONObject.NULL)
        val conn = connection(c,"/api/localproof/devices/$deviceId/observations")
        conn.doOutput = true
        conn.setRequestProperty("Content-Type","application/json")
        conn.setRequestProperty("x-localproof-timestamp",timestamp)
        conn.setRequestProperty("x-localproof-signature",signature)
        OutputStreamWriter(conn.outputStream,Charsets.UTF_8).use { it.write(body.toString()) }
        val code=conn.responseCode
        val stream=if(code in 200..299) conn.inputStream else conn.errorStream
        val response=stream.bufferedReader().use{it.readText()}; conn.disconnect()
        if(code !in 200..299) error("Observation rejected ($code): $response")
    }
}
