package com.paynex.localproof

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Signature
import java.security.interfaces.ECPublicKey

object DeviceCrypto {
    private const val ALIAS = "paynex-localproof-device-p256"
    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    private fun coordinate(value: BigInteger): ByteArray {
        val raw = value.toByteArray()
        val unsigned = if (raw.size == 33 && raw[0] == 0.toByte()) raw.copyOfRange(1, raw.size) else raw
        return ByteArray(32).also { unsigned.copyInto(it, 32 - unsigned.size) }
    }
    fun publicJwk(): JSONObject {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = ks.getKey(ALIAS, null)
        if (existing == null) {
            val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore")
            generator.initialize(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_VERIFY)
                .setAlgorithmParameterSpec(java.security.spec.ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .setUserAuthenticationRequired(false)
                .build())
            generator.generateKeyPair()
        }
        val publicKey = ks.getCertificate(ALIAS).publicKey as ECPublicKey
        return JSONObject().put("kty","EC").put("crv","P-256")
            .put("x",b64(coordinate(publicKey.w.affineX))).put("y",b64(coordinate(publicKey.w.affineY))).put("ext",true)
    }
    private fun derToRaw(der: ByteArray): ByteArray {
        var i = 0
        require(der[i++].toInt() == 0x30)
        var sequenceLength = der[i++].toInt() and 0xff
        if ((sequenceLength and 0x80) != 0) { val n=sequenceLength and 0x7f; sequenceLength=0; repeat(n) { sequenceLength=(sequenceLength shl 8) or (der[i++].toInt() and 0xff) } }
        require(der[i++].toInt() == 0x02)
        val rLen=der[i++].toInt() and 0xff; val r=der.copyOfRange(i,i+rLen); i+=rLen
        require(der[i++].toInt() == 0x02)
        val sLen=der[i++].toInt() and 0xff; val s=der.copyOfRange(i,i+sLen)
        fun fixed(v: ByteArray): ByteArray {
            val clean=if(v.size>32 && v[0]==0.toByte()) v.copyOfRange(1,v.size) else v
            require(clean.size<=32)
            return ByteArray(32).also { clean.copyInto(it,32-clean.size) }
        }
        return fixed(r)+fixed(s)
    }
    fun sign(message: String): String {
        val ks=KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val privateKey=ks.getKey(ALIAS,null) as java.security.PrivateKey
        val signer=Signature.getInstance("SHA256withECDSA")
        signer.initSign(privateKey); signer.update(message.toByteArray(Charsets.UTF_8))
        return b64(derToRaw(signer.sign()))
    }
}
