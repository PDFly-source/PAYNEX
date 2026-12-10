package com.paynex.localproof

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class LocalProofNotificationListener : NotificationListenerService() {

    override fun onListenerConnected() {
        super.onListenerConnected()
        Diag.note(this, "listener", "connected")
        ObservationDrainWorker.enqueue(this)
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
        val parsed = NotificationParser.parse(localText)
        if (!parsed.hasSignal) { Diag.note(this, "last_reason", "no amount or reference"); return }
        val direction = parsed.direction
        Diag.note(this, "last_reason", "parsed direction=$direction")

        val minor = parsed.amountMinor
        val utr = parsed.utr
        val observed = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.US).format(Date(sbn.postTime))
        // Keep the raw notification key on-device; only the stable UUID is sent.
        val stableId = ObservationIdentity.stableId(sbn.packageName, sbn.key, sbn.postTime)
        val event = JSONObject().put("event_uuid", stableId)
            .put("source_package", sbn.packageName).put("parser_version", "android-0.3.1")
            .put("currency", "INR").put("direction", direction).put("observed_at", observed)
        if (minor != null && minor > 0) event.put("amount_minor", minor)
        if (!utr.isNullOrBlank()) event.put("utr", utr)

        if (!ObservationQueue.enqueue(this, deviceId, event)) {
            Diag.note(this, "last_reason", "observation queue full")
            return
        }
        ObservationDrainWorker.enqueue(this)
    }

}
