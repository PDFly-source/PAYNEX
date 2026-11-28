package com.paynex.localproof

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.concurrent.Executors

class PaymentNotificationListener : NotificationListenerService() {
    private val executor = Executors.newSingleThreadExecutor()
    private fun allowedPackages(): Set<String> =
        getSharedPreferences("localproof", MODE_PRIVATE)
            .getString("allowed_packages", "com.google.android.apps.nbu.paisa.user,com.phonepe.app,net.one97.paytm,in.org.npci.upiapp")
            .orEmpty().split(",").map { it.trim() }.filter { it.matches(Regex("[A-Za-z0-9_.]{3,180}")) }.toSet()
    private val creditWords = listOf("credited", "received", "payment received", "money received", "paid to you")
    private val excludedWords = listOf("otp", "one time password", "available balance", "minimum balance", "debited", "sent", "failed", "pending")
    private val amountRegex = Regex("(?:₹|INR\\s?)([0-9,]+(?:\\.[0-9]{1,2})?)", RegexOption.IGNORE_CASE)
    private val utrRegex = Regex("(?:UTR|UPI Ref(?:erence)?|RRN|Txn ID)\\s*[:#-]?\\s*([A-Za-z0-9-]{6,80})", RegexOption.IGNORE_CASE)

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        if (sbn.packageName !in allowedPackages()) return
        val extras = sbn.notification.extras
        val title = extras.getCharSequence("android.title")?.toString().orEmpty()
        val text = extras.getCharSequence("android.text")?.toString().orEmpty()
        val combined = "$title $text".take(1200)
        val lower = combined.lowercase()
        if (excludedWords.any { lower.contains(it) }) return
        if (creditWords.none { lower.contains(it) }) return
        val amount = amountRegex.find(combined)?.groupValues?.getOrNull(1)
            ?.replace(",","")?.toBigDecimalOrNull()?.movePointRight(2)?.toLong()
        val utr = utrRegex.find(combined)?.groupValues?.getOrNull(1)
        val whenPosted = sbn.postTime
        executor.execute {
            try { LocalProofClient.submitObservation(applicationContext,sbn.packageName,amount,utr,whenPosted) }
            catch (_: Exception) { /* Best-effort observation; never claim bank confirmation. */ }
        }
    }
    override fun onDestroy() { executor.shutdown(); super.onDestroy() }
}
