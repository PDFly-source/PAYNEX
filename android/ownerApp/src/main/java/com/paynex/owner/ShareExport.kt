package com.paynex.owner

import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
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

    /**
     * Share the QR image straight to one chosen UPI app (ACTION_SEND
     * image/png targeted at its package). Apps that support it open
     * the image in their QR scanner (gallery-scan); apps that do not
     * may just show the image or reject the share — callers must
     * fall back to Save QR + Scan \u2192 gallery and say so honestly.
     * Returns false when the app cannot receive the image at all.
     */
    fun shareBitmapToPackage(
        context: Context,
        bitmap: Bitmap,
        name: String,
        packageName: String
    ): Boolean = try {
        val file = cacheFile(context, name)
        FileOutputStream(file).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        val uri = uriFor(context, file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            setPackage(packageName)
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newUri(context.contentResolver, name, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(intent)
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
        canvas.drawColor(AndroidColor.rgb(7, 25, 46)) // navy #07192E
        val cyan = AndroidColor.rgb(0, 208, 255)      // #00D0FF
        val lime = AndroidColor.rgb(166, 226, 46)     // #A6E22E
        // Shrink-to-fit: a long title/payee/UPI/footer never runs off the card.
        fun fitted(text: String, color: Int, size: Float, bold: Boolean): Paint {
            val p = paint(color, size, bold, Paint.Align.CENTER)
            while (p.textSize > 20f && p.measureText(text) > w - 80f) p.textSize -= 2f
            return p
        }
        canvas.drawRect(0f, 0f, w.toFloat(), 14f, paint(cyan, 1f))
        canvas.drawText("PAYNEX ONE", w / 2f, 110f, paint(AndroidColor.WHITE, 54f, true, Paint.Align.CENTER))
        val titleText = title.ifBlank { "Scan to pay" }
        canvas.drawText(titleText, w / 2f, 175f, fitted(titleText, cyan, 40f, false))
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
            canvas.drawText(payeeName, w / 2f, y, fitted(payeeName, AndroidColor.WHITE, 38f, true)); y += 52f
        }
        if (upiId.isNotBlank()) {
            canvas.drawText(upiId, w / 2f, y, fitted(upiId, AndroidColor.rgb(169, 193, 209), 34f, false)); y += 56f
        }
        if (footer.isNotBlank()) {
            canvas.drawText(footer, w / 2f, (h - 40).toFloat(), fitted(footer, AndroidColor.rgb(169, 193, 209), 28f, false))
        }
        return bmp
    }

    /**
     * Text receipt, derived from the same pure model as the image/PDF so
     * status wording, template tiers and the honest footer (auto-confirm
     * guard + "Bank verified: No" + internal-ledger line) never drift.
     */
    fun receiptLines(order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): List<String> {
        val model = ReceiptModelBuilder.build(order, settings, payeeName, upiId)
        val lines = mutableListOf(
            "PAYNEX ONE \u2014 Receipt",
            "Amount: ${model.amountText}"
        )
        model.details.forEach { detail ->
            val label = if (detail.label == "UPI ID") "UPI" else detail.label
            lines.add("$label: ${detail.value}")
        }
        lines.addAll(model.footerLines)
        return lines
    }

    /** The one real glow logo (res/drawable-nodpi/paynex_logo.png, 512x512). */
    private fun decodeLogo(context: Context): Bitmap? = try {
        BitmapFactory.decodeResource(context.resources, R.drawable.paynex_logo)
    } catch (_: Exception) { null }

    /**
     * Premium glass receipt image (1080px wide, height from measured
     * wrapped text). No Context here, so the header uses the drawn
     * glow-ring P medallion; the Context overload below draws the real
     * logo asset. Existing callers keep working unchanged.
     */
    fun receiptBitmap(order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Bitmap =
        ReceiptRenderer.renderBitmap(
            ReceiptModelBuilder.build(order, settings, payeeName, upiId), logo = null
        )

    /** Same premium receipt with the real R.drawable.paynex_logo drawn in. */
    fun receiptBitmap(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Bitmap =
        ReceiptRenderer.renderBitmap(
            ReceiptModelBuilder.build(order, settings, payeeName, upiId),
            logo = decodeLogo(context)
        )

    fun shareReceiptImage(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Boolean =
        shareBitmap(context, receiptBitmap(context, order, settings, payeeName, upiId),
            "paynex-receipt-${order.reference.ifBlank { order.id }}.png", "Share receipt")

    /** Auto-receipt on auto-confirm: generate + save to gallery, return success. */
    fun saveReceiptToGallery(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Boolean =
        saveBitmapToGallery(context, receiptBitmap(context, order, settings, payeeName, upiId),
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

    /**
     * Premium receipt PDF: the exact image layout drawn scaled onto one
     * A4 page (navy glass, real logo). Scale fits the whole receipt on
     * the page, so detailed/long receipts shrink instead of clipping.
     * pdfFromLines stays for ledger/other text exports.
     */
    fun receiptPdfFile(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): File? {
        val doc = PdfDocument()
        return try {
            val model = ReceiptModelBuilder.build(order, settings, payeeName, upiId)
            val pageWidth = 595; val pageHeight = 842 // A4 @72dpi
            val designHeight = ReceiptRenderer.measureHeight(model)
            val scale = minOf(
                (pageWidth - 40f) / ReceiptRenderer.DESIGN_WIDTH,
                (pageHeight - 40f) / designHeight
            )
            val page = doc.startPage(
                PdfDocument.PageInfo.Builder(pageWidth, pageHeight, 1).create()
            )
            val canvas = page.canvas
            canvas.drawColor(AndroidColor.rgb(7, 25, 46)) // navy #07192E page
            canvas.save()
            canvas.translate(
                (pageWidth - ReceiptRenderer.DESIGN_WIDTH * scale) / 2f,
                (pageHeight - designHeight * scale) / 2f
            )
            canvas.scale(scale, scale)
            ReceiptRenderer.draw(canvas, model, decodeLogo(context))
            canvas.restore()
            doc.finishPage(page)
            val file = cacheFile(
                context, "paynex-receipt-${order.reference.ifBlank { order.id }}.pdf"
            )
            FileOutputStream(file).use { doc.writeTo(it) }
            file
        } catch (_: Exception) {
            null
        } finally {
            doc.close()
        }
    }

    fun shareReceiptPdf(context: Context, order: OrderUi, settings: OwnerSettings, payeeName: String, upiId: String): Boolean {
        val file = receiptPdfFile(context, order, settings, payeeName, upiId) ?: return false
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
