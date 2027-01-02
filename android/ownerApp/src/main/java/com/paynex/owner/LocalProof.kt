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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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

    // ---- Last-stage diagnostics (shown on the LocalProof screen) ----
    // Each stage overwrites its own slot so the owner can see exactly
    // where the chain stopped: seen -> parsed -> queued -> sent -> outcome.
    fun recordStage(context: Context, stage: String, detail: String) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString("stage_$stage", "${Instant.now()}  $detail").apply()
    }
    fun stage(context: Context, stage: String): String =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString("stage_$stage", "") ?: ""

    // ---- Local dedupe ledger (bounded) ----
    private const val KEY_SEEN_KEYS = "seen_notification_keys"
    @Synchronized
    fun alreadyQueued(context: Context, key: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val seen = prefs.getStringSet(KEY_SEEN_KEYS, emptySet()) ?: emptySet()
        if (key in seen) return true
        val next = (seen + key).toList().takeLast(200).toSet()
        prefs.edit().putStringSet(KEY_SEEN_KEYS, next).apply()
        return false
    }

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
        // Self-heal: a credit that arrived while the listener was unbound
        // (APK update, OEM kill) is usually still in the notification
        // shade. Rescan active notifications; the local dedupe ledger +
        // server dedupe make this safe to run on every connect.
        try {
            val active = activeNotifications ?: emptyArray()
            var recovered = 0
            for (sbn in active) {
                if (handleNotification(sbn, fromRescan = true)) recovered++
            }
            if (recovered > 0) DiagnosticsLog.log(
                applicationContext,
                "LocalProof rescan recovered $recovered credit(s) from active notifications"
            )
        } catch (e: Exception) {
            DiagnosticsLog.log(applicationContext, "LocalProof rescan failed: ${e.message}")
        }
        scope.launch { LocalProofSender.flush(applicationContext) }
    }

    override fun onListenerDisconnected() {
        LocalProof.setListenerConnected(applicationContext, false)
        DiagnosticsLog.log(applicationContext, "LocalProof listener disconnected")
        super.onListenerDisconnected()
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn != null && handleNotification(sbn, fromRescan = false)) {
            scope.launch { LocalProofSender.flush(applicationContext) }
        }
    }

    /** Returns true when evidence was queued. */
    private fun handleNotification(sbn: StatusBarNotification, fromRescan: Boolean): Boolean {
        val notification = sbn.notification ?: return false
        val pkg = sbn.packageName ?: return false
        if (pkg == packageName) return false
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
            return false
        }
        if (pkg !in settings.localProofApps) {
            if (relevant) DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: reason=app_not_enabled " +
                    "(observing ${settings.localProofApps.joinToString(",") { appLabelForPackage(it) }})"
            )
            return false
        }

        val extras: Bundle = notification.extras ?: run {
            DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: reason=no_notification_extras"
            )
            return false
        }
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        // ALL text extras, not first-non-blank: Slice/Paytm put the amount
        // in different slots (text vs bigText vs inbox text-lines), and a
        // promo bigText must not shadow the real credit text.
        val textLines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.map { it?.toString().orEmpty() } ?: emptyList()
        val text = Stage15Core.combineNotificationText(
            listOf(
                extras.getCharSequence(Notification.EXTRA_TITLE_BIG)?.toString(),
                extras.getCharSequence(Notification.EXTRA_TEXT)?.toString(),
                extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString(),
                extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString(),
                extras.getCharSequence(Notification.EXTRA_SUMMARY_TEXT)?.toString(),
                extras.getCharSequence(Notification.EXTRA_INFO_TEXT)?.toString()
            ) + textLines
        )
        LocalProof.recordStage(
            applicationContext, "seen",
            "${appLabelForPackage(pkg)} notification seen" +
                if (fromRescan) " (rescan)" else ""
        )

        val result = Stage15Core.parseCreditNotificationWithReason(
            pkg, title, text, settings.parserRules
        )
        val parsed = result.parsed
        if (parsed == null) {
            LocalProof.recordStage(
                applicationContext, "parsed",
                "${appLabelForPackage(pkg)} ignored: ${result.ignoreReason ?: "not_a_credit"}"
            )
            DiagnosticsLog.log(
                applicationContext,
                "LocalProof ignored ${appLabelForPackage(pkg)}: " +
                    "reason=${result.ignoreReason ?: "not_a_credit"}"
            )
            return false
        }
        LocalProof.recordStage(
            applicationContext, "parsed",
            "${OwnerCore.formatMinor(parsed.amountMinor)} from ${appLabelForPackage(pkg)}" +
                if (parsed.utr.isNotBlank()) " UTR ${Stage15Core.maskUtr(parsed.utr)}" else " (no UTR in notification)"
        )
        val dedupeKey = Stage15Core.notificationDedupeKey(
            pkg, sbn.postTime, parsed.amountMinor, parsed.utr
        )
        if (LocalProof.alreadyQueued(applicationContext, dedupeKey)) {
            DiagnosticsLog.log(
                applicationContext,
                "LocalProof duplicate ignored ${OwnerCore.formatMinor(parsed.amountMinor)} from ${appLabelForPackage(pkg)} (already queued)"
            )
            return false
        }
        val evidence = JSONObject()
            .put("amount_minor", parsed.amountMinor)
            .put("utr", parsed.utr)
            .put("app_package", pkg)
            .put("app_label", appLabelForPackage(pkg))
            // Original post time, not sync time: a rescanned/queued credit
            // must match the order that was live when the money landed.
            .put("observed_at", Instant.ofEpochMilli(sbn.postTime).toString())
            .put("source", "notification_listener")
            .put("auto_confirm", settings.autoConfirmEnabled)
            .put("test", settings.sandboxMode)
            .put("bank_verified", false)
        LocalProofQueue.enqueue(applicationContext, evidence)
        DiagnosticsLog.log(
            applicationContext,
            "LocalProof queued ${OwnerCore.formatMinor(parsed.amountMinor)} from ${appLabelForPackage(pkg)} UTR ${Stage15Core.maskUtr(parsed.utr)}"
        )
        LocalProof.recordStage(
            applicationContext, "queued",
            "${OwnerCore.formatMinor(parsed.amountMinor)} from ${appLabelForPackage(pkg)} queued for server"
        )
        PaynexWidgetProvider.refresh(applicationContext)
        return true
    }
}

/** Sends queued evidence; moves server-unmatched items to the unmatched inbox. */
object LocalProofSender {
    data class FlushResult(val sent: Int, val autoConfirmed: Int, val review: Int, val remaining: Int, val error: String?)

    // One flush at a time: listener + app-open + manual sync racing would
    // double-send the same queue item.
    private val flushMutex = Mutex()

    /**
     * Access tokens live 15 minutes; a credit arriving later used to 401
     * in the listener and sit queued forever. Refresh (rotating + saving
     * the new refresh token) exactly like the UI session restore does.
     */
    private suspend fun refreshAccessToken(context: Context, baseUrl: String): String {
        val store = NativeOwnerSessionStore(context)
        val refresh = store.refreshToken()
        if (refresh.isBlank()) return ""
        return try {
            val res = PaynexApi.postRefresh(baseUrl, refresh)
            val access = OwnerCore.cleanNullableString(res.optString("access_token", ""))
            val nextRefresh = OwnerCore.cleanNullableString(res.optString("refresh_token", ""))
            if (nextRefresh.isNotBlank()) store.saveRefreshToken(nextRefresh)
            if (access.isNotBlank()) LocalProof.saveAccessToken(context, access)
            access
        } catch (e: Exception) {
            DiagnosticsLog.log(context, "LocalProof token refresh failed: ${e.message}")
            ""
        }
    }

    suspend fun flush(context: Context, baseUrl: String = OwnerCore.DEFAULT_STAGING_BASE): FlushResult =
        flushMutex.withLock { flushLocked(context, baseUrl) }

    private suspend fun flushLocked(context: Context, baseUrl: String): FlushResult {
        var token = LocalProof.accessToken(context)
        val queue = LocalProofQueue.readAll(context)
        if (queue.isEmpty()) return FlushResult(0, 0, 0, 0, null)
        if (token.isBlank()) token = refreshAccessToken(context, baseUrl)
        if (token.isBlank()) {
            LocalProof.recordStage(context, "sent", "blocked: no valid sign-in token")
            return FlushResult(0, 0, 0, queue.size, "Sign in so queued evidence can sync")
        }
        val settings = LocalSettingsStore.load(context)
        var sent = 0; var auto = 0; var review = 0; var lastError: String? = null
        for (item in queue) {
            val id = OwnerCore.cleanNullableString(item.optString("id", ""))
            try {
                val body = JSONObject(item.toString()).apply { remove("id") }
                val res = try {
                    PaynexApi.postLocalProofEvidence(baseUrl, token, body)
                } catch (e: PaynexHttpException) {
                    if (e.statusCode != 401) throw e
                    val fresh = refreshAccessToken(context, baseUrl)
                    if (fresh.isBlank()) throw e
                    token = fresh
                    PaynexApi.postLocalProofEvidence(baseUrl, token, body)
                }
                LocalProof.recordStage(
                    context, "sent",
                    "${OwnerCore.formatMinor(item.optLong("amount_minor"))} sent to server"
                )
                LocalProof.recordStage(
                    context, "outcome",
                    OwnerCore.cleanNullableString(res.optString("outcome", ""))
                        .ifBlank { OwnerCore.cleanNullableString(res.optString("status", "unknown")) } +
                        OwnerCore.cleanNullableString(res.optString("order_reference", ""))
                            .let { if (it.isBlank()) "" else " $it" } +
                        OwnerCore.cleanNullableString(res.optString("reason", ""))
                            .let { if (it.isBlank()) "" else " ($it)" }
                )
                LocalProofQueue.remove(context, id)
                sent++
                val status = OwnerCore.cleanNullableString(res.optString("status", ""))
                val outcome = OwnerCore.cleanNullableString(res.optString("outcome", ""))
                val matched = res.optBoolean("matched", status.isNotBlank())
                when {
                    res.optBoolean("auto_confirmed", false) || status == "confirmed" -> {
                        auto++
                        DiagnosticsLog.log(context, "LocalProof auto-confirmed ${OwnerCore.formatMinor(item.optLong("amount_minor"))} " +
                            OwnerCore.cleanNullableString(res.optString("order_reference", "")))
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
                LocalProof.recordStage(context, "sent", "failed: $lastError")
                DiagnosticsLog.log(context, "LocalProof sync failed: $lastError")
                break // keep the rest queued (offline-safe)
            }
        }
        PaynexWidgetProvider.refresh(context)
        return FlushResult(sent, auto, review, LocalProofQueue.readAll(context).size, lastError)
    }
}
