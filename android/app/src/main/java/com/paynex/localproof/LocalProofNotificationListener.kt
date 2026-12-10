package com.paynex.localproof

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.security.MessageDigest
import java.util.UUID

class LocalProofNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        Diag.note(this, "listener", "connected")
        drainPendingObservations()
    }

    override fun onListenerDisconnected() {
        super.onListenerDisconnected()
        Diag.note(this, "listener", "disconnected")
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        Diag.bump(this, "count_seen")
        Diag.note(this, "last_package", sbn.packageName)
        Diag.recordPackage(this, sbn.packageName)

        val prefs = getSharedPreferences("localproof", MODE_PRIVATE)
        if (!prefs.getBoolean("consent", false)) { Diag.note(this, "last_reason", "consent off"); return }
        val deviceId = prefs.getString("device_id", "").orEmpty()
        val base = prefs.getString("base", "").orEmpty()
        val allow = prefs.getString("packages", "").orEmpty().split(',').map { it.trim() }.filter { it.isNotBlank() }.toSet()
        if (deviceId.isBlank()) { Diag.note(this, "last_reason", "no device id"); return }
        if (base.isBlank()) { Diag.note(this, "last_reason", "no worker url"); return }
        if (sbn.packageName !in allow) { Diag.note(this, "last_reason", "package not allowed"); return }
        Diag.bump(this, "count_allowed")

        val extras = sbn.notification.extras
        // Notification text is read locally for parsing only; it is never placed in the request.
        val localText = listOf(
            extras.getCharSequence("android.title")?.toString().orEmpty(),
            extras.getCharSequence("android.text")?.toString().orEmpty(),
            extras.getCharSequence("android.bigText")?.toString().orEmpty()
        ).joinToString(" ").take(3000)
        val amountRegex = Regex("(?i)(?:INR|Rs\\.?|₹)\\s*([0-9,]+(?:\\.[0-9]{1,2})?)")
        val amount = amountRegex.find(localText)?.groupValues?.getOrNull(1)?.replace(",", "")?.toBigDecimalOrNull()
        val utr = Regex("(?i)\\b(?:UTR|RRN|UPI REF(?:ERENCE)?|REF(?:ERENCE)? NO)\\s*[:#-]?\\s*([A-Z0-9]{8,22})\\b").find(localText)?.groupValues?.getOrNull(1)
        if (amount == null && utr == null) { Diag.note(this, "last_reason", "no amount or reference"); return }
        val hasCredit = Regex("(?i)\\b(credited|received|deposited|credit to|added to)\\b").containsMatchIn(localText)
        val hasDebit = Regex("(?i)\\b(debited|sent|paid|withdrawn|spent|debit from)\\b").containsMatchIn(localText)
        val direction = if (hasCredit && !hasDebit) "credit" else if (hasDebit && !hasCredit) "debit" else "unknown"
        Diag.note(this, "last_reason", "parsed direction=$direction")

        val minor = amount?.multiply(java.math.BigDecimal(100))?.toLong()
        val observed = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).format(Date(sbn.postTime))
        // Keep the raw notification key on-device; only the stable UUID is sent.
        val identity = "${sbn.packageName}|${sbn.key}|${sbn.postTime}"
        val stableId = UUID.nameUUIDFromBytes(
            MessageDigest.getInstance("SHA-256").digest(identity.toByteArray(Charsets.UTF_8))
        ).toString()
        val event = JSONObject().put("event_uuid", stableId)
            .put("source_package", sbn.packageName).put("parser_version", "android-0.3.0")
            .put("currency", "INR").put("direction", direction).put("observed_at", observed)
        if (minor != null && minor > 0) event.put("amount_minor", minor)
        if (!utr.isNullOrBlank()) event.put("utr", utr)

        if (!ObservationQueue.enqueue(this, deviceId, event)) {
            Diag.note(this, "last_reason", "observation queue full")
            return
        }
        drainPendingObservations()
    }

    private fun drainPendingObservations() {
        val prefs = getSharedPreferences("localproof", MODE_PRIVATE)
        if (!prefs.getBoolean("consent", false)) return
        val base = prefs.getString("base", "").orEmpty()
        if (base.isBlank()) return
        Thread {
            val failure = ObservationQueue.drain(this) { queuedDeviceId, queuedEvent ->
                Api.send(base, queuedDeviceId, queuedEvent)
                Diag.bump(this, "count_sent")
                Diag.note(this, "last_result", "sent ok")
                Diag.note(this, "last_error", "")
            }
            if (failure != null) {
                Diag.bump(this, "count_failed")
                Diag.note(this, "last_result", "queued for retry")
                Diag.note(this, "last_error", failure.message ?: failure.javaClass.simpleName)
            }
        }.start()

    }
}
