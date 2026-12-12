package com.paynex.owner

import android.content.Context

data class NativeOwnerSession(
    val accessToken: String,
    val refreshToken: String,
    val ownerEmail: String,
    val authMethod: String
)

class NativeOwnerSessionStore(context: Context) {
    private val prefs = context.getSharedPreferences("paynex_native_owner_session", Context.MODE_PRIVATE)

    fun saveRefreshToken(token: String) {
        prefs.edit().putString("refresh_token_enc", SecureStore.encrypt(token)).apply()
    }

    fun refreshToken(): String = SecureStore.decrypt(prefs.getString("refresh_token_enc", ""))

    fun clear() {
        prefs.edit().clear().apply()
    }
}
