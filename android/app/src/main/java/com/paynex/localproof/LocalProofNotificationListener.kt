package com.paynex.localproof

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

class LocalProofNotificationListener : NotificationListenerService() {
    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if(sbn==null) return
        val prefs=getSharedPreferences("localproof",MODE_PRIVATE)
        if(!prefs.getBoolean("consent",false)) return
        val deviceId=prefs.getString("device_id","").orEmpty()
        val base=prefs.getString("base","").orEmpty()
        val allow=prefs.getString("packages","").orEmpty().split(',').map{it.trim()}.filter{it.isNotBlank()}.toSet()
        if(deviceId.isBlank()||base.isBlank()||sbn.packageName !in allow) return
        val extras=sbn.notification.extras
        // Notification text is read locally for parsing only; it is never placed in the request.
        val localText=listOf(
            extras.getCharSequence("android.title")?.toString().orEmpty(),
            extras.getCharSequence("android.text")?.toString().orEmpty(),
            extras.getCharSequence("android.bigText")?.toString().orEmpty()
        ).joinToString(" ").take(3000)
        val amountRegex=Regex("(?i)(?:INR|Rs\\.?|₹)\\s*([0-9,]+(?:\\.[0-9]{1,2})?)")
        val amount=amountRegex.find(localText)?.groupValues?.getOrNull(1)?.replace(",","")?.toBigDecimalOrNull()
        val utr=Regex("(?i)\\b(?:UTR|RRN|UPI REF(?:ERENCE)?|REF(?:ERENCE)? NO)\\s*[:#-]?\\s*([A-Z0-9]{8,22})\\b").find(localText)?.groupValues?.getOrNull(1)
        if(amount==null && utr==null) return
        val hasCredit=Regex("(?i)\\b(credited|received|deposited|credit to|added to)\\b").containsMatchIn(localText)
        val hasDebit=Regex("(?i)\\b(debited|sent|paid|withdrawn|spent|debit from)\\b").containsMatchIn(localText)
        val direction=if(hasCredit && !hasDebit) "credit" else if(hasDebit && !hasCredit) "debit" else "unknown"
        val minor=amount?.multiply(java.math.BigDecimal(100))?.toLong()
        val observed=SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX",Locale.US).format(Date(sbn.postTime))
        val event=JSONObject().put("event_uuid",UUID.randomUUID().toString())
            .put("source_package",sbn.packageName).put("parser_version","android-0.1.0")
            .put("currency","INR").put("direction",direction).put("observed_at",observed)
        if(minor!=null && minor>0) event.put("amount_minor",minor)
        if(!utr.isNullOrBlank()) event.put("utr",utr)
        Thread { try { Api.send(base,deviceId,event) } catch (_:Exception) { /* No silent paid-state action; user can inspect API/device state. */ } }.start()
    }
}
