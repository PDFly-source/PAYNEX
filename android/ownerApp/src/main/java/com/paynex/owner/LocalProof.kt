package com.paynex.owner

import android.app.Notification
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import androidx.core.app.NotificationManagerCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant

/**
 * LocalProof: owner-consented notification observation.
 *
 * Honesty rules enforced here:
 * - Only packages the owner explicitly toggled ON are read.
 * - Only UPI *credit* notifications are parsed; OTP notifications are
 *   rejected before any amount scan and are never stored or sent.
 * - Evidence is queued on-device first (offline-safe), then sent to the
 *   server. A matched notification auto-confirms on the server when the
 *   owner's auto-confirm toggle is ON (default); mismatch / duplicate /
 *   ambiguous matches stay in observed review for the owner.
 * - bank_verified is never claimed by this client.
 */
object LocalProof {
    private const val PREFS = "paynex_localproof_state"
    const val KEY_LISTENER_CONNECTED = "listener_connected"
    const val KEY_LAST_EVENT = "last_event"
    const val KEY_TODAY_MINOR = "today_minor"
    const val KEY_TODAY_DAY = "today_day"
    const val KEY_ACCESS_TOKEN_ENC = "access_token_enc"

    fun isListenerEnabled(context: Context): Boolean =
        NotificationManagerCompat.getEnabledListenerPackages(context).contains(context.packageName)

    fun isListenerConnected(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_LISTENER_CONNECTED, false)

    fun setListenerConnected(context: Context, connected: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putBoolean(KEY_LISTENER_CONNECTED, connected).apply()
        PaynexWidgetProvider.refresh(context)
    }

    fun openListenerSettings(context: Context) {
        val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(intent) } catch (_: Exception) {
            try {
                context.startActivity(
                    Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (_: Exception) { }
        }
    }

    /** Encrypted access token so the service can flush evidence while UI is closed. */
    fun saveAccessToken(context: Context, token: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY_ACCESS_TOKEN_ENC, SecureStore.encrypt(token)).apply()
    }

    fun accessToken(context: Context): String = SecureStore.decrypt(
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_ACCESS_TOKEN_ENC, "")
    )

    fun clearAccessToken(context: Context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().remove(KEY_ACCESS_TOKEN_ENC).apply()
    }

    fun recordTodayCollection(context: Context, todayMinor: Long) {
        val day = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).toString()
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putLong(KEY_TODAY_MINOR, todayMinor).putString(KEY_TODAY_DAY, day).apply()
        PaynexWidgetProvider.refresh(context)
    }

    fun todayCollection(context: Context): Long {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val day = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Kolkata")).toString()
        return if (prefs.getString(KEY_TODAY_DAY, "") == day) prefs.getLong(KEY_TODAY_MINOR, 0L) else 0L
    }

    fun componentName(context: Context): ComponentName =
        ComponentName(context, LocalProofListenerService::class.java)

    fun requestRebind(context: Context) {
        try { NotificationListenerService.requestRebind(componentName(context)) } catch (_: Exception) { }
    }
}

class LocalProofListenerService : NotificationListenerService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onListenerConnected() {
        super.onListenerConnected()
        LocalProof.setListenerConnected(applicationContext, true)
        val settings = LocalSettingsStore.load(applicationContext)
        DiagnosticsLog.log(
            applicationContext,
            "LocalProof listener connected: permission=granted enabled=${settings.localProofEnabled} " +
                "apps=${settings.localProofApps.joinToString(",") { appLabelForPackage(it) }}"
        )
        scope.launch { LocalProofSender.flush(applicationContext) }
    }

    override fun onListenerDisconnected() {
        LocalProof.setListenerConnected(applicationContext, false)
        DiagnosticsLog.log(applicationContext, "LocalProof listener disconnected")
        super.onListenerDisconnected()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        val notification = sbn?.notification ?: return
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        val settings = LocalSettingsStore.load(applicationContext)
        // Diagnostics: every ignored notification from a known UPI app
        // (or an owner-toggled app) records WHY, so a pending order
        // after a credit alert is explainable from the Diagnostics
        // screen instead of silent. Unknown packages are not logged
        // (would flood the log with every app on the phone).
        val relevant = pkg in settings.localProofApps ||
            KNOWN_UPI_APPS.any { it.first == pkg }
        if (!settings.localProofEnabled) {
            if (relevant) DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: reason=localproof_disabled"
            )
            return
        }
        if (pkg !in settings.localProofApps) {
            if (relevant) DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: reason=app_not_enabled " +
                    "(observing ${settings.localProofApps.joinToString(",") { appLabelForPackage(it) }})"
            )
            return
        }

        val extras: Bundle = notification.extras ?: run {
            DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: reason=no_notification_extras"
            )
            return
        }
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = listOf(
            extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty(),
            extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty(),
            extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().orEmpty()
        ).firstOrNull { it.isNotBlank() }.orEmpty()

        val result = Stage15Core.parseCreditNotificationWithReason(
            pkg, title, text, settings.parserRules
        )
        val parsed = result.parsed
        if (parsed == null) {
            DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: " +
                    "reason=${result.ignoreReason ?: "not_a_credit"}"
            )
            return
        }
        val evidence = JSONObject()
            .put("amount_minor", parsed.amountMinor)
            .put("utr", parsed.utr)
            .put("app_package", pkg)
            .put("app_label", appLabelForPackage(pkg))
            .put("observed_at", Instant.now().toString())
            .put("source", "notification_listener")
            .put("auto_confirm", settings.autoConfirmEnabled)
            .put("test", settings.sandboxMode)
            .put("bank_verified", false)
        LocalProofQueue.enqueue(applicationContext, evidence)
        DiagnosticsLog.log(
            applicationContext,
            "LocalProof queued ${OwnerCore.formatMinor(parsed.amountMinor)} from ${appLabelForPackage(pkg)} UTR ${Stage15Core.maskUtr(parsed.utr)}"
        )
        PaynexWidgetProvider.refresh(applicationContext)
        scope.launch { LocalProofSender.flush(applicationContext) }
    }
}

/** Sends queued evidence; moves server-unmatched items to the unmatched inbox. */
object LocalProofSender {
    data class FlushResult(val sent: Int, val autoConfirmed: Int, val review: Int, val remaining: Int, val error: String?)

    suspend fun flush(context: Context, baseUrl: String = OwnerCore.DEFAULT_STAGING_BASE): FlushResult {
        val token = LocalProof.accessToken(context)
        val queue = LocalProofQueue.readAll(context)
        if (queue.isEmpty()) return FlushResult(0, 0, 0, 0, null)
        if (token.isBlank()) {
            return FlushResult(0, 0, 0, queue.size, "Sign in so queued evidence can sync")
        }
        val settings = LocalSettingsStore.load(context)
        var sent = 0; var auto = 0; var review = 0; var lastError: String? = null
        for (item in queue) {
            val id = OwnerCore.cleanNullableString(item.optString("id", ""))
            try {
                val body = JSONObject(item.toString()).apply { remove("id") }
                val res = PaynexApi.postLocalProofEvidence(baseUrl, token, body)
                LocalProofQueue.remove(context, id)
                sent++
                val status = OwnerCore.cleanNullableString(res.optString("status", ""))
                val outcome = OwnerCore.cleanNullableString(res.optString("outcome", ""))
                val matched = res.optBoolean("matched", status.isNotBlank())
                when {
                    res.optBoolean("auto_confirmed", false) || status == "confirmed" -> {
                        auto++
                        DiagnosticsLog.log(context, "LocalProof auto-confirmed ${OwnerCore.formatMinor(item.optLong("amount_minor"))}")
                        if (settings.ttsEnabled) {
                            VoiceTts.announceAutoConfirmed(context, item.optLong("amount_minor"), settings)
                        }
                        if (settings.telegramNotifyEnabled) {
                            runCatching {
                                PaynexApi.postTelegramNotify(baseUrl, token, JSONObject()
                                    .put("chat_id", settings.telegramChatId)
                                    .put("event", "auto_confirmed")
                                    .put("amount_minor", item.optLong("amount_minor"))
                                    .put("utr_masked", Stage15Core.maskUtr(OwnerCore.cleanNullableString(item.optString("utr", ""))))
                                    .put("message", "Auto-confirmed • Notification matched ${OwnerCore.formatMinor(item.optLong("amount_minor"))}"))
                            }
                        }
                    }
                    outcome == "sandbox_recorded" || outcome == "ignored_non_credit" ||
                        outcome == "duplicate_notification" -> {
                        // Test/non-credit/duplicate evidence: recorded
                        // server-side only; a cross-app duplicate of the
                        // same credit must not announce or match again.
                        DiagnosticsLog.log(context, "LocalProof $outcome ${OwnerCore.formatMinor(item.optLong("amount_minor"))}")
                    }
                    !matched -> {
                        // Server already recorded this in its unmatched inbox
                        // (outcome unmatched/ambiguous_review); adding a local
                        // copy would duplicate it in the UI. Only keep a local
                        // copy when the server gave no outcome at all.
                        if (outcome.isBlank()) LocalProofQueue.addUnmatched(context, item)
                        review++
                        DiagnosticsLog.log(context, "LocalProof unmatched ${OwnerCore.formatMinor(item.optLong("amount_minor"))} in server inbox ($outcome)")
                    }
                    else -> {
                        review++
                        if (settings.ttsEnabled) {
                            VoiceTts.announceReview(context, item.optLong("amount_minor"), settings)
                        }
                    }
                }
            } catch (e: Exception) {
                // Permanent per-item rejections (duplicate UTR 409, invalid
                // evidence 400/422) must not head-of-line block the queue:
                // the server recorded the review; drop locally and continue.
                // Auth/network/5xx keep the queue for a later flush.
                if (e is PaynexHttpException && e.statusCode in listOf(400, 409, 422)) {
                    LocalProofQueue.remove(context, id)
                    sent++; review++
                    DiagnosticsLog.log(context, "LocalProof evidence to review (${e.errorCode ?: e.statusCode}): ${e.message}")
                    continue
                }
                lastError = e.message ?: "Sync failed"
                DiagnosticsLog.log(context, "LocalProof sync failed: $lastError")
                break // keep the rest queued (offline-safe)
            }
        }
        PaynexWidgetProvider.refresh(context)
        return FlushResult(sent, auto, review, LocalProofQueue.readAll(context).size, lastError)
    }
}
