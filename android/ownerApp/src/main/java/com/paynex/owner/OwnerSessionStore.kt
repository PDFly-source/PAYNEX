package com.paynex.owner

import android.content.Context

/** PAYNEX-owned native session credentials; refresh material is encrypted with Android Keystore. */
class OwnerSessionStore(context: Context) {
    private val preferences = context.getSharedPreferences("paynex_native_owner_session", Context.MODE_PRIVATE)

    fun save(payload: org.json.JSONObject) {
        val access = payload.optString("access_token")
        val refresh = payload.optString("refresh_token")
        require(access.isNotBlank() && refresh.isNotBlank()) { "Invalid PAYNEX session response" }
        preferences.edit()
            .putString("access_enc", SecureStore.encrypt(access))
            .putString("refresh_enc", SecureStore.encrypt(refresh))
            .putLong("access_expires_at", System.currentTimeMillis() + payload.optLong("access_expires_in", 0L) * 1000L)
            .putString("owner_email", payload.optString("owner_email"))
            .putString("auth_method", payload.optString("auth_method"))
            .putString("session_id", payload.optString("session_id"))
            .apply()
    }

    fun accessToken(): String = SecureStore.decrypt(preferences.getString("access_enc", null))
    fun refreshToken(): String = SecureStore.decrypt(preferences.getString("refresh_enc", null))
    fun ownerEmail(): String = preferences.getString("owner_email", "") ?: ""
    fun authMethod(): String = preferences.getString("auth_method", "") ?: ""
    fun isAccessNearExpiry(): Boolean = preferences.getLong("access_expires_at", 0L) <= System.currentTimeMillis() + 60_000L
    fun hasRefreshToken(): Boolean = refreshToken().isNotBlank()

    fun clear() {
        preferences.edit().clear().apply()
    }
}
