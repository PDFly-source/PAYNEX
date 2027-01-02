package com.paynex.owner

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color as AndroidColor
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.core.content.FileProvider
import com.paynex.owner.ui.components.generateQrBitmap
import java.io.File
import java.io.FileOutputStream

/** Real share/save helpers: receipt image + PDF, QR card image, CSV/PDF export. */
object ShareExport {

    fun copyText(context: Context, label: String, value: String) {
        val cb = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cb.setPrimaryClip(ClipData.newPlainText(label, value))
    }

    fun shareText(context: Context, value: String, title: String = "Share PAYNEX") {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, value)
        }
        context.startActivity(Intent.createChooser(intent, title))
    }

    private fun cacheFile(context: Context, name: String): File {
        val dir = File(context.cacheDir, "shared").apply { mkdirs() }
        return File(dir, name)
    }

    private fun uriFor(context: Context, file: File): Uri =
        FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)

    fun shareFile(context: Context, file: File, mime: String, title: String) {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uriFor(context, file))
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, title))
    }

    fun shareBitmap(context: Context, bitmap: Bitmap, name: String, title: String): Boolean = try {
        val file = cacheFile(context, name)
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        shareFile(context, file, "image/png", title)
        true
    } catch (_: Exception) { false }

    /** Save a bitmap to Pictures/PAYNEX via MediaStore (API 29+ scoped, legacy below). */
    fun saveBitmapToGallery(context: Context, bitmap: Bitmap, name: String): Boolean { return try {
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, name)
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/PAYNEX")
                put(MediaStore.Images.Media.IS_PENDING, 1)
            }
        }
        val uri = context.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
            ?: return false
        context.contentResolver.openOutputStream(uri)?.use { out ->
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        } ?: return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            values.clear(); values.put(MediaStore.Images.Media.IS_PENDING, 0)
            context.contentResolver.update(uri, values, null, null)
        }
        true
    } catch (_: Exception) { false } }

    private fun paint(color: Int, size: Float, bold: Boolean = false, align: Paint.Align = Paint.Align.LEFT): Paint =
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            textSize = size
            textAlign = align
            typeface = if (bold) android.graphics.Typeface.DEFAULT_BOLD else android.graphics.Typeface.DEFAULT
        }

    /**
     * Branded QR card bitmap. QR modules stay pure black on solid white with a
     * quiet zone; navy/cyan/lime branding lives outside the scannable area.
     * One PAYNEX logo treatment: wordmark text (the in-app logo asset is the
     * single logo; exported cards carry the wordmark to stay crisp).
     */
    fun qrCardBitmap(
        payload: String,
        title: String,
        amountMinor: Long?,
        payeeName: String,
        upiId: String,
        footer: String,
        showAmount: Boolean
    ): Bitmap? {
        val qr = generateQrBitmap(payload, 720) ?: return null
        val w = 900; val h = 1240
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(AndroidColor.rgb(4, 16, 30))
        val cyan = AndroidColor.rgb(0, 207, 255)
        val lime = AndroidColor.rgb(166, 226, 46)
        canvas.drawRect(0f, 0f, w.toFloat(), 14f, paint(cyan, 1f))
        canvas.drawText("PAYNEX ONE", w / 2f, 110f, paint(AndroidColor.WHITE, 54f, true, Paint.Align.CENTER))
        canvas.drawText(title.ifBlank { "Scan to pay" }, w / 2f, 175f, paint(cyan, 40f, false, Paint.Align.CENTER))
        // White QR plate with quiet zone
        val plate = android.graphics.RectF(90f, 220f, w - 90f, 940f)
        canvas.drawRoundRect(plate, 36f, 36f, paint(AndroidColor.WHITE, 1f))
        canvas.drawBitmap(qr, null, android.graphics.RectF(130f, 260f, w - 130f, 900f), null)
        var y = 1010f
        if (showAmount && amountMinor != null && amountMinor > 0) {
            canvas.drawText(OwnerCore.formatMinor(amountMinor), w / 2f, y, paint(lime, 64f, true, Paint.Align.CENTER))
            y += 62f
        }
        if (payeeName.isNotBlank()) {
            canvas.drawText(payeeName, w / 2f, y, paint(AndroidColor.WHITE, 38f, true, Paint.Align.CENTER)); y += 52f
        }
        if (upiId.isNotBlank()) {
            canvas.drawText(upiId, w / 2f, y, paint(AndroidColor.rgb(184, 204, 221), 34f, false, Paint.Align.CENTER)); y += 56f
        }
        if (footer.isNotBlank()) {
            canvas.drawText(footer, w / 2f, (h - 40).toFloat(), paint(AndroidColor.rgb(126, 151, 171), 28f, false, Paint.Align.CENTER))
        }
        return bmp
    }

    fun receiptLines(order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): List<String> {
        val statusLine = when {
            order.autoConfirmed -> "Auto-confirmed • Notification matched"
            order.status == "confirmed" -> "Confirmed by owner"
            order.status == "observed_paid" -> "Observed paid — review needed"
            else -> order.status.replace('_', ' ').replaceFirstChar { it.uppercase() }
        }
        val base = mutableListOf(
            "PAYNEX ONE — Receipt",
            "Amount: ${OwnerCore.formatMinor(order.payableAmountMinor)}",
            "Status: $statusLine",
            "Reference: ${order.reference.ifBlank { order.id }}",
            "Payee: ${payeeName.ifBlank { "Owner" }}",
            "UPI: $upiId"
        )
        if (settings.receiptTemplate != "minimal") {
            if (order.note.isNotBlank()) base.add("Note: ${order.note}")
            if (order.customerName.isNotBlank()) base.add("Customer: ${order.customerName}")
            if (order.utrMasked.isNotBlank()) base.add("UTR: ${order.utrMasked}")
            val whenText = OwnerCore.formatIst(order.confirmedAt.ifBlank { order.createdAt })
            if (whenText.isNotBlank()) base.add("Time: $whenText")
        }
        if (settings.receiptTemplate == "detailed") {
            base.add("Order ID: ${order.id}")
            if (order.offsetPaise > 0) base.add("Paise offset: +${order.offsetPaise}p")
            if (order.appSource.isNotBlank()) base.add("Source app: ${order.appSource}")
        }
        // An auto-confirmed receipt must not claim "Confirmed by owner"
        // from a stale saved footer default.
        val footer = settings.receiptFooter.ifBlank { "Bank verified: No." }
        base.add(
            if (order.autoConfirmed && footer.startsWith("Confirmed by owner")) {
                "Auto-confirmed \u2022 Notification matched. Bank verified: No."
            } else footer
        )
        return base
    }

    fun receiptBitmap(order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Bitmap {
        val lines = receiptLines(order, settings, payeeName, upiId)
        val w = 900
        val margin = 60f
        val maxTextWidth = w - margin * 2
        val lineH = 56
        // Wrap by measured width (never truncate): long references,
        // UPI IDs and the auto-confirmed label used to run off the
        // right edge of the receipt image.
        data class Row(val text: String, val isTitle: Boolean, val isAmount: Boolean)
        val rows = lines.flatMapIndexed { index, line ->
            val isTitle = index == 0
            val isAmount = line.startsWith("Amount:")
            val p = paint(AndroidColor.WHITE, if (isTitle) 48f else 36f, isTitle || isAmount)
            OwnerCore.wrapTextByWidth(line, maxTextWidth) { p.measureText(it) }
                .map { Row(it, isTitle, isAmount) }
        }
        val h = 180 + rows.size * lineH + 80
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        canvas.drawColor(AndroidColor.rgb(4, 16, 30))
        canvas.drawRect(0f, 0f, w.toFloat(), 12f, paint(AndroidColor.rgb(0, 207, 255), 1f))
        var y = 110f
        rows.forEach { row ->
            val color = when {
                row.isTitle -> AndroidColor.WHITE
                row.isAmount -> AndroidColor.rgb(166, 226, 46)
                else -> AndroidColor.rgb(220, 235, 245)
            }
            canvas.drawText(
                row.text, margin, y,
                paint(color, if (row.isTitle) 48f else 36f, row.isTitle || row.isAmount)
            )
            y += lineH
        }
        return bmp
    }

    fun shareReceiptImage(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Boolean =
        shareBitmap(context, receiptBitmap(order, settings, payeeName, upiId),
            "paynex-receipt-${order.reference.ifBlank { order.id }}.png", "Share receipt")

    /** Auto-receipt on auto-confirm: generate + save to gallery, return success. */
    fun saveReceiptToGallery(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Boolean =
        saveBitmapToGallery(context, receiptBitmap(order, settings, payeeName, upiId),
            "paynex-receipt-${order.reference.ifBlank { order.id }}.png")

    fun pdfFromLines(context: Context, fileName: String, title: String, lines: List<String>): File? = try {
        val doc = PdfDocument()
        val pageWidth = 595; val pageHeight = 842 // A4 @72dpi
        var pageNumber = 1
        var index = 0
        // Pre-wrap every line by measured width so paging never
        // truncates or duplicates text at a page break.
        val bodyPaint = paint(AndroidColor.rgb(30, 45, 60), 12f)
        val wrappedLines = lines.flatMap { line ->
            OwnerCore.wrapTextByWidth(line, pageWidth - 80f) { bodyPaint.measureText(it) }
        }
        while (index < wrappedLines.size || pageNumber == 1) {
            val page = doc.startPage(PdfDocument.PageInfo.Builder(pageWidth, pageHeight, pageNumber).create())
            val canvas = page.canvas
            canvas.drawColor(AndroidColor.WHITE)
            var y = 56f
            if (pageNumber == 1) {
                canvas.drawText(title.take(48), 40f, y, paint(AndroidColor.rgb(4, 16, 30), 22f, true)); y += 36f
            }
            while (index < wrappedLines.size && y < pageHeight - 48f) {
                canvas.drawText(wrappedLines[index], 40f, y, bodyPaint)
                y += 20f; index++
            }
            doc.finishPage(page)
            pageNumber++
            if (index >= wrappedLines.size) break
        }
        val file = cacheFile(context, fileName)
        FileOutputStream(file).use { doc.writeTo(it) }
        doc.close()
        file
    } catch (_: Exception) { null }

    fun shareReceiptPdf(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Boolean {
        val file = pdfFromLines(
            context, "paynex-receipt-${order.reference.ifBlank { order.id }}.pdf",
            "PAYNEX ONE Receipt", receiptLines(order, settings, payeeName, upiId)
        ) ?: return false
        shareFile(context, file, "application/pdf", "Share receipt PDF")
        return true
    }

    fun shareCsv(context: Context, fileName: String, csv: String): Boolean = try {
        val file = cacheFile(context, fileName)
        file.writeText(csv)
        shareFile(context, file, "text/csv", "Export CSV")
        true
    } catch (_: Exception) { false }

    fun sharePdfLines(context: Context, fileName: String, title: String, lines: List<String>): Boolean {
        val file = pdfFromLines(context, fileName, title, lines) ?: return false
        shareFile(context, file, "application/pdf", title)
        return true
    }
}
