package com.paynex.localproof

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Network-constrained, persistent retry worker for queued LocalProof observations. */
class ObservationDrainWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val prefs = applicationContext.getSharedPreferences("localproof", Context.MODE_PRIVATE)
        val canSend = {
            val current = applicationContext.getSharedPreferences("localproof", Context.MODE_PRIVATE)
            current.getBoolean("consent", false) &&
                current.getString("device_id", "").orEmpty().isNotBlank()
        }
        if (!canSend()) return Result.success()
        val base = prefs.getString("base", "").orEmpty()
        if (base.isBlank()) return Result.retry()

        val failure = ObservationQueue.drain(applicationContext, canSend) { deviceId, event ->
            Api.send(base, deviceId, event)
            Diag.bump(applicationContext, "count_sent")
            Diag.note(applicationContext, "last_result", "sent ok")
            Diag.note(applicationContext, "last_error", "")
        }
        if (failure != null) {
            Diag.bump(applicationContext, "count_failed")
            Diag.note(applicationContext, "last_result", "queued for retry")
            Diag.note(applicationContext, "last_error", failure.message ?: failure.javaClass.simpleName)
            return Result.retry()
        }
        return Result.success()
    }

    companion object {
        private const val UNIQUE_WORK = "localproof-observation-drain"

        fun enqueue(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = OneTimeWorkRequestBuilder<ObservationDrainWorker>()
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                UNIQUE_WORK,
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                request
            )
        }
    }
}
