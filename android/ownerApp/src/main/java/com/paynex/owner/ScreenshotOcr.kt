package com.paynex.owner

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * On-device OCR for payment screenshots (ML Kit bundled text
 * recognition — runs offline on the phone, no image leaves the device
 * for OCR). Extracted fields are evidence claims for server matching,
 * never proof of payment by themselves.
 */
object ScreenshotOcr {
    const val ENGINE = "mlkit_on_device"

    suspend fun recognizeText(bitmap: Bitmap): String =
        suspendCancellableCoroutine { cont ->
            val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            recognizer.process(InputImage.fromBitmap(bitmap, 0))
                .addOnSuccessListener { result ->
                    recognizer.close()
                    if (cont.isActive) cont.resume(result.text)
                }
                .addOnFailureListener { e ->
                    recognizer.close()
                    if (cont.isActive) cont.resumeWithException(e)
                }
            cont.invokeOnCancellation { runCatching { recognizer.close() } }
        }

    suspend fun extractFields(bitmap: Bitmap): Pair<String, VerifyIntentCore.OcrFields> {
        val text = recognizeText(bitmap)
        return text to VerifyIntentCore.extractOcrFields(text)
    }

    /** Decode image bytes (gallery pick or stored checkout screenshot). */
    fun decodeBitmap(bytes: ByteArray): Bitmap? =
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)

    /** Downscale + JPEG-encode so uploads fit the 512KB server cap. */
    fun encodeForUpload(bitmap: Bitmap, maxDimension: Int = 1280): Pair<String, String> {
        val scale = minOf(1f, maxDimension.toFloat() / maxOf(bitmap.width, bitmap.height))
        val scaled = if (scale < 1f) {
            Bitmap.createScaledBitmap(
                bitmap,
                maxOf(1, (bitmap.width * scale).toInt()),
                maxOf(1, (bitmap.height * scale).toInt()),
                true
            )
        } else bitmap
        val out = java.io.ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
        val base64 = android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
        return "image/jpeg" to base64
    }
}
