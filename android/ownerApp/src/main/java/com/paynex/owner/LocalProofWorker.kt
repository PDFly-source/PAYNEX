package com.paynex.owner

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Permanent self-healing for auto-confirm (2027-01-02 13:48 IST: a
 * Rs1 Slice+Paytm credit arrived while the app was closed and the
 * order stayed pending).
 *
 * WorkManager survives app close, process death, lock screen and
 * reboot. Every run:
 *  1. requestRebind() the notification listener — if Android/OEM
 *     killed or unbound it, the rebind reconnects it and its
 *     onListenerConnected rescan recovers credits still in the shade;
 *  2. flush the offline evidence queue (refreshing the access token,
 *     with the concurrent-refresh race handled in LocalProofSender);
 *  3. reconcile server unmatched credits / observed orders against
 *     live exact-amount orders (inside flush, even when queue empty).
 *
 * Periodic period is 15 minutes (WorkManager minimum). A one-time
 * expedited-by-backoff run is also enqueued whenever evidence is
 * queued or a flush fails, so offline -> online recovery does not
 * wait for the next period.
 */
class LocalProofWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val context = applicationContext
        val settings = LocalSettingsStore.load(context)
        if (settings.localProofEnabled && LocalProof.isListenerEnabled(context)) {
            LocalProof.requestRebind(context)
        }
        val result = LocalProofSender.flush(context)
        DiagnosticsLog.log(
            context,
            "LocalProof worker: sent=${result.sent} auto=${result.autoConfirmed} " +
                "reconciled=${result.reconciledConfirmed} queued=${result.remaining}" +
                (result.error?.let { " error=$it" } ?: "")
        )
        // Retry with backoff while evidence is still queued (offline,
        // token trouble, server 5xx). Reconcile-only failures also
        // retry so an unmatched credit eventually links.
        return if (result.remaining > 0 || result.error != null) {
            Result.retry()
        } else {
            Result.success()
        }
    }

    companion object {
        private const val PERIODIC_NAME = "paynex_localproof_periodic"
        private const val ONETIME_NAME = "paynex_localproof_flush"

        private fun networkConstraints(): Constraints =
            Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()

        /** Idempotent: safe to call on every app open / listener connect. */
        fun schedulePeriodic(context: Context) {
            runCatching {
                val request = PeriodicWorkRequestBuilder<LocalProofWorker>(
                    15, TimeUnit.MINUTES
                )
                    .setConstraints(networkConstraints())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
                    .build()
                WorkManager.getInstance(context.applicationContext)
                    .enqueueUniquePeriodicWork(
                        PERIODIC_NAME,
                        ExistingPeriodicWorkPolicy.KEEP,
                        request
                    )
            }
        }

        /** Flush soon (evidence queued / flush failed / listener dropped). */
        fun scheduleFlush(context: Context) {
            runCatching {
                val request = OneTimeWorkRequestBuilder<LocalProofWorker>()
                    .setConstraints(networkConstraints())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                    .build()
                WorkManager.getInstance(context.applicationContext)
                    .enqueueUniqueWork(
                        ONETIME_NAME,
                        ExistingWorkPolicy.APPEND_OR_REPLACE,
                        request
                    )
            }
            schedulePeriodic(context)
        }
    }
}
