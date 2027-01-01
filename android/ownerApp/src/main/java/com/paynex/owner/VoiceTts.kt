package com.paynex.owner

import android.content.Context
import android.speech.tts.TextToSpeech
import java.util.Locale

/** Owner voice announcements (auto-confirm, observed review). One engine, lazy init. */
object VoiceTts {
    private var engine: TextToSpeech? = null
    private var ready = false
    private var pending: Pair<String, OwnerSettings>? = null

    @Synchronized
    fun speak(context: Context, text: String, settings: OwnerSettings) {
        if (!settings.ttsEnabled || text.isBlank()) return
        val appContext = context.applicationContext
        if (engine == null) {
            pending = text to settings
            engine = TextToSpeech(appContext) { status ->
                synchronized(this) {
                    ready = status == TextToSpeech.SUCCESS
                    val queued = pending
                    pending = null
                    if (ready && queued != null) speakNow(queued.first, queued.second)
                }
            }
            return
        }
        if (ready) speakNow(text, settings) else pending = text to settings
    }

    private fun speakNow(text: String, settings: OwnerSettings) {
        val tts = engine ?: return
        try {
            val locale = when (settings.ttsLanguage) {
                "hi-IN" -> Locale("hi", "IN")
                "as-IN" -> Locale("as", "IN")
                else -> Locale("en", "IN")
            }
            tts.language = locale
            tts.setSpeechRate(settings.ttsRate.coerceIn(0.5f, 2.0f))
            tts.setPitch(settings.ttsPitch.coerceIn(0.5f, 2.0f))
            tts.speak(text, TextToSpeech.QUEUE_ADD, null, "paynex-${System.currentTimeMillis()}")
        } catch (_: Exception) { }
    }

    fun announceAutoConfirmed(context: Context, amountMinor: Long, settings: OwnerSettings) {
        speak(context, "Payment received ${amountMinor / 100} rupees. Auto-confirmed. Notification matched.", settings)
    }

    fun announceReview(context: Context, amountMinor: Long, settings: OwnerSettings) {
        speak(context, "Payment needs review ${amountMinor / 100} rupees. Please check Orders.", settings)
    }

    @Synchronized
    fun shutdown() {
        try { engine?.stop(); engine?.shutdown() } catch (_: Exception) { }
        engine = null; ready = false; pending = null
    }
}
