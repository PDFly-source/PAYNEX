package com.paynex.owner

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.tanh

/**
 * Premium success chime, synthesised on-device (no audio asset, no
 * network): a soft-bass + E5 → A5 → C#6 → E6 arpeggio with harmonic
 * shimmer and gentle stereo widening, played alongside the existing
 * voice announcement. Fire-and-forget on a short background thread;
 * any audio failure is silent — the visual animation, haptics and
 * voice still carry the confirmation.
 *
 * Stream choice: USAGE_MEDIA / CONTENT_TYPE_MUSIC, like the
 * PhonePe/GPay success sounds. It plays at the media volume the
 * owner already controls (never raised by us), is not silenced by
 * notification-volume / notification-channel settings the way the
 * old USAGE_ASSISTANCE_SONIFICATION routing could be, and transient
 * MAY_DUCK audio focus politely ducks other audio (and lets a
 * following VoiceTts announcement duck us in turn) instead of
 * clashing with it. Respect for the owner: a silent ringer skips
 * the chime entirely (haptics + animation still fire), and zero
 * media volume is left at zero — we never force volume up.
 * There is no dedicated sound on/off setting yet (only
 * OwnerSettings.ttsEnabled for voice); when one is added it should
 * gate this call.
 */
object SuccessChime {

    @Volatile private var playing = false

    fun play(context: Context) {
        if (playing) return
        val appContext = context.applicationContext
        val audioManager =
            appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        // Respect a silent ringer: no chime, celebration stays visual/haptic.
        if (audioManager?.ringerMode == AudioManager.RINGER_MODE_SILENT) return
        playing = true
        thread(name = "paynex-success-chime", isDaemon = true) {
            var track: AudioTrack? = null
            var focusRequest: AudioFocusRequest? = null
            try {
                val attributes = AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
                if (audioManager != null) {
                    val request = AudioFocusRequest.Builder(
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                    )
                        .setAudioAttributes(attributes)
                        .setOnAudioFocusChangeListener { /* duck/loss: chime is short, just finish */ }
                        .build()
                    focusRequest = request
                    // Even if focus is denied we still play: this is the
                    // one confirmation moment and the track is ~1.5s.
                    audioManager.requestAudioFocus(request)
                }

                val sampleRate = 44_100
                // E5 A5 C#6 E6 — bright A-major arpeggio, premium not beepy.
                val notes = doubleArrayOf(659.25, 880.0, 1108.73, 1318.51)
                val pans = doubleArrayOf(-0.28, -0.10, 0.10, 0.28) // stereo widening
                val noteGapSec = 0.11
                val totalSec = 1.55
                val totalSamples = (sampleRate * totalSec).toInt()
                val left = DoubleArray(totalSamples)
                val right = DoubleArray(totalSamples)
                for (i in 0 until totalSamples) {
                    val t = i.toDouble() / sampleRate
                    // Soft bass foundation: A2 + E3, slow decay, centred.
                    val bassEnv = minOf(1.0, t / 0.03) * exp(-2.4 * t)
                    val bass = 0.42 * bassEnv * (
                        sin(2 * PI * 110.0 * t) + 0.55 * sin(2 * PI * 164.81 * t)
                        )
                    var l = bass
                    var r = bass
                    for ((index, freq) in notes.withIndex()) {
                        val start = index * noteGapSec
                        if (t < start) continue
                        val local = t - start
                        // Gentle attack, long premium decay, 2nd-harmonic
                        // body + faint 3rd-harmonic shimmer.
                        val attack = minOf(1.0, local / 0.015)
                        val envelope = attack * exp(-2.9 * local)
                        val tone = envelope * (
                            sin(2 * PI * freq * local) +
                                0.38 * sin(2 * PI * freq * 2 * local) +
                                0.14 * sin(2 * PI * freq * 3 * local)
                            )
                        val pan = pans[index]
                        l += tone * (1.0 - maxOf(0.0, pan))
                        r += tone * (1.0 + minOf(0.0, pan))
                    }
                    left[i] = l
                    right[i] = r
                }
                // Soft limiter (tanh) then peak-normalise to 0.92 of full
                // scale: clearly audible at normal media volume — the old
                // fixed 0.30 amplitude was far too quiet — with no clipping.
                var peak = 0.0
                for (i in 0 until totalSamples) {
                    left[i] = tanh(1.35 * left[i])
                    right[i] = tanh(1.35 * right[i])
                    peak = maxOf(peak, kotlin.math.abs(left[i]), kotlin.math.abs(right[i]))
                }
                val scale = if (peak > 0.0) 0.92 / peak else 0.0
                val buffer = ShortArray(totalSamples * 2) // interleaved stereo
                for (i in 0 until totalSamples) {
                    buffer[i * 2] = (left[i] * scale * Short.MAX_VALUE)
                        .toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                    buffer[i * 2 + 1] = (right[i] * scale * Short.MAX_VALUE)
                        .toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                }

                track = AudioTrack.Builder()
                    .setAudioAttributes(attributes)
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
                            .build()
                    )
                    .setBufferSizeInBytes(buffer.size * 2)
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .build()
                track.write(buffer, 0, buffer.size)
                track.setVolume(1f, 1f)
                track.play()
                Thread.sleep((totalSec * 1000).toLong() + 150)
            } catch (_: Exception) {
                // Silent failure: never crash a payment confirmation for sound.
            } finally {
                try { track?.stop() } catch (_: Exception) { }
                try { track?.release() } catch (_: Exception) { }
                focusRequest?.let { request ->
                    try { audioManager?.abandonAudioFocusRequest(request) } catch (_: Exception) { }
                }
                playing = false
            }
        }
    }
}
