package com.paynex.owner

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import kotlin.concurrent.thread
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/**
 * Premium success chime, synthesised on-device (no audio asset, no
 * network): a soft E5 → A5 → D6 arpeggio with exponential decay,
 * played alongside the existing voice announcement. Fire-and-forget
 * on a short background thread; any audio failure is silent — the
 * visual animation and voice still carry the confirmation.
 */
object SuccessChime {

    @Volatile private var playing = false

    fun play() {
        if (playing) return
        playing = true
        thread(name = "paynex-success-chime", isDaemon = true) {
            try {
                val sampleRate = 44_100
                val notes = doubleArrayOf(659.25, 880.0, 1174.66) // E5 A5 D6
                val noteGapSec = 0.13
                val totalSec = 1.15
                val totalSamples = (sampleRate * totalSec).toInt()
                val buffer = ShortArray(totalSamples)
                for (i in 0 until totalSamples) {
                    val t = i.toDouble() / sampleRate
                    var sample = 0.0
                    for ((index, freq) in notes.withIndex()) {
                        val start = index * noteGapSec
                        if (t >= start) {
                            val local = t - start
                            // Gentle attack, long premium decay + soft harmonic.
                            val attack = minOf(1.0, local / 0.02)
                            val envelope = attack * exp(-3.2 * local)
                            sample += envelope * (
                                sin(2 * PI * freq * local) +
                                    0.35 * sin(2 * PI * freq * 2 * local)
                                )
                        }
                    }
                    buffer[i] = (sample * 0.30 * Short.MAX_VALUE)
                        .toInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                }
                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(buffer.size * 2)
                    .setTransferMode(AudioTrack.MODE_STATIC)
                    .build()
                track.write(buffer, 0, buffer.size)
                track.play()
                Thread.sleep((totalSec * 1000).toLong() + 150)
                track.stop()
                track.release()
            } catch (_: Exception) {
                // Silent failure: never crash a payment confirmation for sound.
            } finally {
                playing = false
            }
        }
    }
}
