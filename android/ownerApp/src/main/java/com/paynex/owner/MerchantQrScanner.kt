package com.paynex.owner

import android.graphics.Bitmap
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Merchant QR import decode: ML Kit barcode scanning, bundled model,
 * fully on-device — the QR image never leaves the phone. Only the
 * decoded upi://pay payload text is parsed (VerifyIntentCore) and,
 * if the owner saves, the extracted fields go to PAYNEX settings.
 * Decoding a QR proves nothing about the account; auto-fill is not
 * verification with NPCI/the provider.
 */
object MerchantQrScanner {
    const val ENGINE = "mlkit_barcode_on_device"

    /** First QR payload in the image, or null when none is readable. */
    suspend fun decodeQrPayload(bitmap: Bitmap): String? =
        suspendCancellableCoroutine { cont ->
            val scanner = BarcodeScanning.getClient()
            scanner.process(InputImage.fromBitmap(bitmap, 0))
                .addOnSuccessListener { barcodes ->
                    scanner.close()
                    val payload = barcodes
                        .firstOrNull { it.format == Barcode.FORMAT_QR_CODE }
                        ?.rawValue?.trim()?.ifBlank { null }
                        ?: barcodes.firstOrNull()?.rawValue?.trim()?.ifBlank { null }
                    if (cont.isActive) cont.resume(payload)
                }
                .addOnFailureListener { e ->
                    scanner.close()
                    if (cont.isActive) cont.resumeWithException(e)
                }
            cont.invokeOnCancellation { runCatching { scanner.close() } }
        }

    /** Decode + parse/verify fields for setup auto-fill. */
    suspend fun importFromBitmap(
        bitmap: Bitmap
    ): Pair<String?, VerifyIntentCore.MerchantQrImport> {
        val payload = decodeQrPayload(bitmap)
        return payload to VerifyIntentCore.parseMerchantQrPayload(payload)
    }
}
