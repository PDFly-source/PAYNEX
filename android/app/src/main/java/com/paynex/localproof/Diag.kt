package com.paynex.localproof

import android.content.Context

/**
 * Local, on-device diagnostics for the observation pipeline.
 *
 * Only decision metadata is kept: package names, counts, reason codes and the last
 * HTTP/error string. Notification text, amounts and references are never stored here.
 */
object Diag {
    private const val FILE = "localproof_diag"
    private const val RECENT_PACKAGES = "recent_packages"
    private const val MAX_PACKAGES = 4

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun note(ctx: Context, key: String, value: String) {
        prefs(ctx).edit().putString(key, value.take(220)).apply()
    }

    fun bump(ctx: Context, key: String) {
        val p = prefs(ctx)
        p.edit().putInt(key, p.getInt(key, 0) + 1).apply()
    }

    fun recordPackage(ctx: Context, packageName: String) {
        val p = prefs(ctx)
        val recent = (p.getString(RECENT_PACKAGES, "").orEmpty())
            .split('|').filter { it.isNotBlank() }.toMutableList()
        if (!recent.contains(packageName)) recent.add(0, packageName)
        while (recent.size > MAX_PACKAGES) recent.removeAt(recent.size - 1)
        p.edit().putString(RECENT_PACKAGES, recent.joinToString("|")).apply()
    }

    fun snapshot(ctx: Context): String {
        val p = prefs(ctx)
        val seen = p.getInt("count_seen", 0)
        val allowed = p.getInt("count_allowed", 0)
        val sent = p.getInt("count_sent", 0)
        val failed = p.getInt("count_failed", 0)
        val listener = p.getString("listener", "not connected").orEmpty()
        val lastPackage = p.getString("last_package", "-").orEmpty()
        val lastReason = p.getString("last_reason", "-").orEmpty()
        val lastResult = p.getString("last_result", "-").orEmpty()
        val lastError = p.getString("last_error", "").orEmpty()
        val recent = p.getString(RECENT_PACKAGES, "").orEmpty().split('|').filter { it.isNotBlank() }
        return buildString {
            append("listener: ").append(listener).append('\n')
            append("seen ").append(seen).append(" · allowed ").append(allowed)
            append(" · sent ").append(sent).append(" · failed ").append(failed).append('\n')
            append("last package: ").append(lastPackage).append('\n')
            append("last reason: ").append(lastReason).append('\n')
            append("last result: ").append(lastResult)
            if (lastError.isNotBlank()) append("\nerror: ").append(lastError)
            if (recent.isNotEmpty()) append("\nseen packages: ").append(recent.joinToString(", "))
        }
    }

    fun reset(ctx: Context) {
        prefs(ctx).edit().clear().apply()
    }
}
