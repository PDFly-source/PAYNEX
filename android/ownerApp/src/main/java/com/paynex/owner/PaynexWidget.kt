package com.paynex.owner

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/**
 * Home-screen widget: today's confirmed collection, LocalProof listener dot,
 * tap = open app, QR button = open Collect (quick QR).
 */
class PaynexWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        ids.forEach { id -> manager.updateAppWidget(id, buildViews(context)) }
    }

    companion object {
        const val EXTRA_OPEN_COLLECT_QR = "open_collect_qr"

        fun refresh(context: Context) {
            try {
                val manager = AppWidgetManager.getInstance(context)
                val ids = manager.getAppWidgetIds(ComponentName(context, PaynexWidgetProvider::class.java))
                ids.forEach { id -> manager.updateAppWidget(id, buildViews(context)) }
            } catch (_: Exception) { }
        }

        private fun buildViews(context: Context): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_paynex)
            val today = LocalProof.todayCollection(context)
            val settings = LocalSettingsStore.load(context)
            val listening = settings.localProofEnabled && LocalProof.isListenerEnabled(context)
            views.setTextViewText(R.id.widget_amount, OwnerCore.formatMinor(today))
            views.setTextViewText(
                R.id.widget_status,
                when {
                    settings.collectionPaused -> "● Collection paused"
                    listening -> "● LocalProof listening • Auto-confirm ${if (settings.autoConfirmEnabled) "ON" else "OFF"}"
                    settings.localProofEnabled -> "○ Permission NOT granted — auto-confirm off"
                    else -> "○ LocalProof off"
                }
            )
            val openIntent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            views.setOnClickPendingIntent(
                R.id.widget_root,
                PendingIntent.getActivity(
                    context, 1, openIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )
            val qrIntent = Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra(EXTRA_OPEN_COLLECT_QR, true)
            views.setOnClickPendingIntent(
                R.id.widget_qr_button,
                PendingIntent.getActivity(
                    context, 2, qrIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )
            return views
        }
    }
}
