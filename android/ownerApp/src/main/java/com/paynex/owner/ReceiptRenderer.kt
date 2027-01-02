package com.paynex.owner

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color as AndroidColor
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import com.paynex.owner.ui.components.generateQrBitmap
import kotlin.math.max
import kotlin.math.min

/**
 * Premium PAYNEX ONE receipt: one pure model, one renderer shared by the
 * shared/saved PNG image and the A4 PDF so both always show the same
 * honest status, footer and details.
 *
 * Design tokens (match the retokenized app theme): navy #07192E,
 * cyan #00D0FF, lime #A6E22E, amber #F2B84B, muted #A9C1D1, glass
 * radius 22dp (66 design px at the 1080px-wide render scale).
 */

enum class ReceiptStatusTone { LIME, AMBER, MUTED }

data class ReceiptDetail(
    val label: String,
    val value: String,
    /** ID-like values (reference, UPI, UTR, order id) render monospace. */
    val mono: Boolean = false
)

/** Pure receipt content: no Android types, JVM-testable. */
data class ReceiptModel(
    val amountText: String,
    val statusLabel: String,
    val statusTone: ReceiptStatusTone,
    val reference: String,
    val details: List<ReceiptDetail>,
    /** Guarded owner footer + "Bank verified: No" + internal-ledger line. */
    val footerLines: List<String>,
    /**
     * QR payload: a receipt reference summary only. It is deliberately
     * NOT a upi:// payment intent, and the rendered label says so.
     */
    val qrPayload: String,
    val template: String
)

object ReceiptModelBuilder {

    fun build(
        order: OrderUi,
        settings: OwnerSettings,
        payeeName: String,
        upiId: String
    ): ReceiptModel {
        // Full honest status label — same wording the text receipt has
        // always used; auto-confirmed is never dressed up as owner/bank
        // confirmation.
        val statusLabel = when {
            order.confirmationLabel.isNotBlank() -> order.confirmationLabel
            order.autoConfirmed -> "Auto-confirmed • Notification matched"
            order.status == "confirmed" -> "Confirmed by owner"
            order.status == "observed_paid" -> "Observed paid — review needed"
            else -> order.status.replace('_', ' ').replaceFirstChar { it.uppercase() }
        }
        val tone = when {
            order.autoConfirmed || order.status == "confirmed" -> ReceiptStatusTone.LIME
            order.status == "observed_paid" || order.status == "pending" -> ReceiptStatusTone.AMBER
            else -> ReceiptStatusTone.MUTED // expired / rejected / cancelled / other
        }
        val reference = order.reference.ifBlank { order.id }
        val amountText = OwnerCore.formatMinor(order.payableAmountMinor)

        val details = mutableListOf(
            ReceiptDetail("Status", statusLabel),
            ReceiptDetail("Reference", reference, mono = true),
            ReceiptDetail("Payee", payeeName.ifBlank { "Owner" }),
            ReceiptDetail("UPI ID", upiId.ifBlank { "Not set" }, mono = true)
        )
        // Template tiers mirror receiptLines(): minimal = core only,
        // classic/standard adds note/customer/UTR/time, detailed adds
        // order id / paise offset / source app.
        if (settings.receiptTemplate != "minimal") {
            if (order.note.isNotBlank()) details.add(ReceiptDetail("Note", order.note))
            if (order.customerName.isNotBlank()) {
                details.add(ReceiptDetail("Customer", order.customerName))
            }
            if (order.utrMasked.isNotBlank()) {
                details.add(ReceiptDetail("UTR", order.utrMasked, mono = true))
            }
            val whenText = OwnerCore.formatIst(order.confirmedAt.ifBlank { order.createdAt })
            if (whenText.isNotBlank()) details.add(ReceiptDetail("Time", whenText))
        }
        if (settings.receiptTemplate == "detailed") {
            details.add(ReceiptDetail("Order ID", order.id, mono = true))
            if (order.offsetPaise > 0) {
                details.add(ReceiptDetail("Paise offset", "+${order.offsetPaise}p"))
            }
            if (order.appSource.isNotBlank()) {
                details.add(ReceiptDetail("Source app", order.appSource))
            }
        }

        // Footer guard: an auto-confirmed receipt must not claim
        // "Confirmed by owner" from a stale saved footer default.
        val rawFooter = settings.receiptFooter.ifBlank { "Bank verified: No." }
        val guardedFooter =
            if (order.autoConfirmed && rawFooter.startsWith("Confirmed by owner")) {
                (order.confirmationLabel.ifBlank {
                    "Auto-confirmed • Notification matched"
                }) + ". Bank verified: No."
            } else {
                rawFooter
            }
        val footerLines = mutableListOf(guardedFooter)
        if (!guardedFooter.contains("Bank verified: No")) {
            footerLines.add("Bank verified: No.")
        }
        footerLines.add("Internal ledger receipt — not a bank statement.")

        // ASCII-safe payload (no ₹ / •) so any scanner reads it cleanly.
        val amountPlain = String.format(
            java.util.Locale.US, "%.2f", order.payableAmountMinor / 100.0
        )
        val qrPayload = "PAYNEX receipt $reference INR $amountPlain " +
            statusLabel.replace('•', '-').replace('—', '-')

        return ReceiptModel(
            amountText = amountText,
            statusLabel = statusLabel,
            statusTone = tone,
            reference = reference,
            details = details,
            footerLines = footerLines,
            qrPayload = qrPayload,
            template = settings.receiptTemplate
        )
    }
}

/**
 * Canvas renderer at a fixed 1080px design width; height is computed
 * from measured, wrapped text (wrapTextByWidth — never clipped, long
 * references/UPI IDs hard-split). The PDF path draws the same layout
 * scaled into an A4 page.
 */
object ReceiptRenderer {

    const val DESIGN_WIDTH = 1080

    // Theme tokens.
    private val NAVY = AndroidColor.rgb(7, 25, 46)        // #07192E
    private val NAVY_TOP = AndroidColor.rgb(11, 42, 74)   // gradient lift
    private val NAVY_DEEP = AndroidColor.rgb(4, 16, 30)   // gradient floor
    private val CYAN = AndroidColor.rgb(0, 208, 255)      // #00D0FF
    private val LIME = AndroidColor.rgb(166, 226, 46)     // #A6E22E
    private val AMBER = AndroidColor.rgb(242, 184, 75)    // #F2B84B
    private val MUTED = AndroidColor.rgb(169, 193, 209)   // #A9C1D1
    private val TEXT_SOFT = AndroidColor.rgb(230, 242, 249)

    // Layout (design px; ~3x dp, so 66 = 22dp glass radius).
    private const val OUTER_PAD = 44f
    private const val CARD_PAD = 56f
    private const val CARD_RADIUS = 66f
    private const val CONTENT_X = OUTER_PAD + CARD_PAD          // 100
    private const val CONTENT_W = DESIGN_WIDTH - 2 * CONTENT_X  // 880
    private const val HEADER_H = 132f
    private const val LABEL_COL_W = 272f
    private const val COL_GAP = 28f
    private const val VALUE_COL_W = CONTENT_W - LABEL_COL_W - COL_GAP // 580
    private const val QR_PLATE = 330f

    private fun withAlpha(color: Int, alpha: Int): Int =
        (alpha shl 24) or (color and 0x00FFFFFF)

    private fun paint(
        color: Int,
        size: Float,
        bold: Boolean = false,
        align: Paint.Align = Paint.Align.LEFT,
        mono: Boolean = false,
        italic: Boolean = false,
        letterSpacing: Float = 0f
    ): Paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        this.color = color
        textSize = size
        textAlign = align
        typeface = when {
            mono -> Typeface.MONOSPACE
            bold -> Typeface.DEFAULT_BOLD
            italic -> Typeface.create(Typeface.DEFAULT, Typeface.ITALIC)
            else -> Typeface.DEFAULT
        }
        if (letterSpacing != 0f) this.letterSpacing = letterSpacing
    }

    private fun toneColor(tone: ReceiptStatusTone): Int = when (tone) {
        ReceiptStatusTone.LIME -> LIME
        ReceiptStatusTone.AMBER -> AMBER
        ReceiptStatusTone.MUTED -> MUTED
    }

    private fun labelPaint(): Paint =
        paint(MUTED, 30f, bold = true, letterSpacing = 0.08f)

    private fun valuePaint(detail: ReceiptDetail): Paint =
        paint(TEXT_SOFT, 37f, mono = detail.mono)

    private fun wrap(text: String, maxWidth: Float, p: Paint): List<String> =
        OwnerCore.wrapTextByWidth(text, maxWidth) { p.measureText(it) }

    /** Everything measured once so height and drawing can never drift. */
    private class Plan(
        val height: Int,
        val heroSize: Float,
        val pillLines: List<String>,
        val pillWidth: Float,
        val pillHeight: Float,
        val detailRows: List<Pair<List<String>, List<String>>>, // label lines, value lines
        val detailRowHeights: List<Float>,
        val qrLabelLines: List<String>,
        val footerWrapped: List<List<String>>
    )

    private fun plan(model: ReceiptModel): Plan {
        // Amount hero: shrink to fit rather than clip a huge amount.
        var heroSize = 98f
        val heroPaint = paint(LIME, heroSize, bold = true).apply {
            fontFeatureSettings = "\"tnum\""
        }
        while (heroSize > 56f && heroPaint.measureText(model.amountText) > CONTENT_W) {
            heroSize -= 4f
            heroPaint.textSize = heroSize
        }

        val pillPaint = paint(toneColor(model.statusTone), 34f, bold = true)
        val pillTextW = CONTENT_W - 68f - 38f // side padding + dot & gap
        val pillLines = wrap(model.statusLabel, pillTextW, pillPaint)
        val pillWidth = if (pillLines.size == 1) {
            min(CONTENT_W, pillPaint.measureText(pillLines[0]) + 68f + 38f)
        } else {
            CONTENT_W
        }
        val pillHeight = pillLines.size * 44f + 34f

        val lp = labelPaint()
        val detailRows = model.details.map { detail ->
            wrap(detail.label.uppercase(), LABEL_COL_W, lp) to
                wrap(detail.value, VALUE_COL_W, valuePaint(detail))
        }
        val detailRowHeights = detailRows.map { (labelLines, valueLines) ->
            max(labelLines.size * 40f, valueLines.size * 46f) + 30f
        }

        val qrLabelLines = wrap(
            "Receipt reference QR — not a payment QR",
            CONTENT_W,
            paint(MUTED, 30f, align = Paint.Align.CENTER)
        )
        val footerPaint = paint(MUTED, 32f)
        val footerWrapped = model.footerLines.map { wrap(it, CONTENT_W, footerPaint) }

        var h = OUTER_PAD + CARD_PAD
        h += HEADER_H + 40f + 44f                       // header, divider gap
        h += 44f + heroSize * 1.12f + 36f               // amount label + hero
        h += pillHeight + 48f                           // status pill
        h += detailRowHeights.sum() + 52f               // details grid
        h += QR_PLATE + 28f + qrLabelLines.size * 40f + 48f
        h += 36f + footerWrapped.sumOf { it.size } * 42f
        h += CARD_PAD + OUTER_PAD
        return Plan(
            height = h.toInt() + 2,
            heroSize = heroSize,
            pillLines = pillLines,
            pillWidth = pillWidth,
            pillHeight = pillHeight,
            detailRows = detailRows,
            detailRowHeights = detailRowHeights,
            qrLabelLines = qrLabelLines,
            footerWrapped = footerWrapped
        )
    }

    fun measureHeight(model: ReceiptModel): Int = plan(model).height

    /** Render the receipt image bitmap. [logo] is the one real glow logo
     *  (R.drawable.paynex_logo) when the caller has a Context; without it
     *  a drawn glow-ring "P" medallion in the same treatment is used. */
    fun renderBitmap(model: ReceiptModel, logo: Bitmap?): Bitmap {
        val bmp = Bitmap.createBitmap(
            DESIGN_WIDTH, measureHeight(model), Bitmap.Config.ARGB_8888
        )
        draw(Canvas(bmp), model, logo)
        return bmp
    }

    private fun drawLines(
        canvas: Canvas,
        lines: List<String>,
        x: Float,
        top: Float,
        p: Paint,
        lineHeight: Float
    ) {
        var baseline = top - p.fontMetrics.ascent
        for (line in lines) {
            canvas.drawText(line, x, baseline, p)
            baseline += lineHeight
        }
    }

    private fun gradientDivider(canvas: Canvas, y: Float) {
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(
                CONTENT_X, y, CONTENT_X + CONTENT_W, y,
                intArrayOf(withAlpha(CYAN, 0), withAlpha(CYAN, 160), withAlpha(LIME, 160), withAlpha(LIME, 0)),
                floatArrayOf(0f, 0.35f, 0.7f, 1f),
                Shader.TileMode.CLAMP
            )
        }
        canvas.drawRect(CONTENT_X, y, CONTENT_X + CONTENT_W, y + 2.5f, p)
    }

    private fun drawLogoMedallion(canvas: Canvas, x: Float, y: Float, logo: Bitmap?) {
        val rect = RectF(x, y, x + HEADER_H, y + HEADER_H)
        val radius = 36f
        // Soft glow behind the medallion (layered, no blur filter so the
        // PDF canvas renders it identically).
        val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = RadialGradient(
                rect.centerX(), rect.centerY(), HEADER_H * 0.95f,
                intArrayOf(withAlpha(CYAN, 72), withAlpha(CYAN, 0)),
                null, Shader.TileMode.CLAMP
            )
        }
        canvas.drawCircle(rect.centerX(), rect.centerY(), HEADER_H * 0.95f, glow)

        if (logo != null) {
            canvas.save()
            val clip = Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) }
            canvas.clipPath(clip)
            canvas.drawBitmap(logo, null, rect, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
            canvas.restore()
        } else {
            // Drawn fallback in the same glow treatment: navy disc,
            // cyan-to-lime ring, gradient P. Not a second logo design.
            canvas.drawRoundRect(rect, radius, radius, paint(NAVY_DEEP, 1f))
            val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                strokeWidth = 6f
                shader = LinearGradient(
                    rect.left, rect.top, rect.right, rect.bottom,
                    CYAN, LIME, Shader.TileMode.CLAMP
                )
            }
            val inset = RectF(rect.left + 7f, rect.top + 7f, rect.right - 7f, rect.bottom - 7f)
            canvas.drawRoundRect(inset, radius - 6f, radius - 6f, ring)
            val pPaint = paint(CYAN, 76f, bold = true, align = Paint.Align.CENTER).apply {
                shader = LinearGradient(
                    rect.left, rect.top, rect.right, rect.bottom,
                    CYAN, LIME, Shader.TileMode.CLAMP
                )
            }
            val baseline = rect.centerY() - (pPaint.fontMetrics.ascent + pPaint.fontMetrics.descent) / 2f
            canvas.drawText("P", rect.centerX(), baseline, pPaint)
        }
        val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2.5f
            color = withAlpha(CYAN, 120)
        }
        canvas.drawRoundRect(rect, radius, radius, border)
    }

    /**
     * Draw the full receipt at design scale with its top-left at (0,0).
     * Callers scale/translate the canvas first for PDF. Returns the
     * design height drawn.
     */
    fun draw(canvas: Canvas, model: ReceiptModel, logo: Bitmap?): Float {
        val plan = plan(model)
        val w = DESIGN_WIDTH.toFloat()
        val h = plan.height.toFloat()

        // Navy gradient background + cyan/lime radial glows.
        val bg = Paint().apply {
            shader = LinearGradient(
                0f, 0f, 0f, h,
                intArrayOf(NAVY_TOP, NAVY, NAVY_DEEP),
                floatArrayOf(0f, 0.45f, 1f),
                Shader.TileMode.CLAMP
            )
        }
        canvas.drawRect(0f, 0f, w, h, bg)
        fun glow(cx: Float, cy: Float, r: Float, color: Int, alpha: Int) {
            val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                shader = RadialGradient(
                    cx, cy, r,
                    intArrayOf(withAlpha(color, alpha), withAlpha(color, 0)),
                    null, Shader.TileMode.CLAMP
                )
            }
            canvas.drawCircle(cx, cy, r, p)
        }
        glow(120f, 90f, 560f, CYAN, 66)
        glow(w - 90f, h - 140f, 520f, LIME, 42)
        glow(w - 60f, 260f, 380f, CYAN, 30)

        // Glass card: layered shadow, translucent fill, top sheen,
        // specular gradient border.
        val card = RectF(OUTER_PAD, OUTER_PAD, w - OUTER_PAD, h - OUTER_PAD)
        canvas.drawRoundRect(
            RectF(card.left, card.top + 20f, card.right, card.bottom + 20f),
            CARD_RADIUS, CARD_RADIUS, paint(withAlpha(AndroidColor.BLACK, 80), 1f)
        )
        canvas.drawRoundRect(
            RectF(card.left, card.top + 10f, card.right, card.bottom + 10f),
            CARD_RADIUS, CARD_RADIUS, paint(withAlpha(AndroidColor.BLACK, 50), 1f)
        )
        canvas.drawRoundRect(card, CARD_RADIUS, CARD_RADIUS, paint(withAlpha(AndroidColor.WHITE, 16), 1f))
        canvas.save()
        val cardClip = Path().apply { addRoundRect(card, CARD_RADIUS, CARD_RADIUS, Path.Direction.CW) }
        canvas.clipPath(cardClip)
        val sheen = Paint().apply {
            shader = LinearGradient(
                0f, card.top, 0f, card.top + h * 0.38f,
                intArrayOf(withAlpha(AndroidColor.WHITE, 30), withAlpha(AndroidColor.WHITE, 0)),
                null, Shader.TileMode.CLAMP
            )
        }
        canvas.drawRect(card, sheen)
        canvas.restore()
        val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2.5f
            shader = LinearGradient(
                0f, card.top, 0f, card.bottom,
                intArrayOf(
                    withAlpha(AndroidColor.WHITE, 115),
                    withAlpha(CYAN, 70),
                    withAlpha(AndroidColor.WHITE, 20)
                ),
                floatArrayOf(0f, 0.4f, 1f),
                Shader.TileMode.CLAMP
            )
        }
        canvas.drawRoundRect(card, CARD_RADIUS, CARD_RADIUS, border)

        var y = OUTER_PAD + CARD_PAD

        // Header: logo + wordmark + Receipt.
        drawLogoMedallion(canvas, CONTENT_X, y, logo)
        val textX = CONTENT_X + HEADER_H + 36f
        drawLines(
            canvas, listOf("PAYNEX ONE"), textX, y + 16f,
            paint(AndroidColor.WHITE, 56f, bold = true, letterSpacing = 0.04f), 66f
        )
        drawLines(
            canvas, listOf("Receipt"), textX, y + 82f,
            paint(CYAN, 40f, bold = true), 48f
        )
        y += HEADER_H + 40f
        gradientDivider(canvas, y)
        y += 44f

        // Amount hero.
        drawLines(
            canvas, listOf("AMOUNT"), CONTENT_X, y,
            paint(MUTED, 30f, bold = true, letterSpacing = 0.22f), 40f
        )
        val heroPaint = paint(LIME, plan.heroSize, bold = true).apply {
            fontFeatureSettings = "\"tnum\"" // tabular figures
        }
        drawLines(canvas, listOf(model.amountText), CONTENT_X, y + 44f, heroPaint, plan.heroSize * 1.12f)
        y += 44f + plan.heroSize * 1.12f + 36f

        // Status pill (tone: lime confirmed, amber observed/pending,
        // muted expired/rejected).
        val tone = toneColor(model.statusTone)
        val pill = RectF(CONTENT_X, y, CONTENT_X + plan.pillWidth, y + plan.pillHeight)
        canvas.drawRoundRect(pill, plan.pillHeight / 2f, plan.pillHeight / 2f, paint(withAlpha(tone, 30), 1f))
        val pillBorder = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 2f
            color = withAlpha(tone, 150)
        }
        canvas.drawRoundRect(pill, plan.pillHeight / 2f, plan.pillHeight / 2f, pillBorder)
        canvas.drawCircle(CONTENT_X + 34f + 9f, y + 17f + 22f, 9f, paint(tone, 1f))
        drawLines(
            canvas, plan.pillLines, CONTENT_X + 34f + 38f, y + 17f,
            paint(tone, 34f, bold = true), 44f
        )
        y += plan.pillHeight + 48f

        // Details grid: label column + wrapped value column.
        model.details.forEachIndexed { index, detail ->
            val (labelLines, valueLines) = plan.detailRows[index]
            drawLines(canvas, labelLines, CONTENT_X, y + 15f, labelPaint(), 40f)
            drawLines(
                canvas, valueLines, CONTENT_X + LABEL_COL_W + COL_GAP, y + 15f,
                valuePaint(detail), 46f
            )
            y += plan.detailRowHeights[index]
            if (index < model.details.lastIndex) {
                canvas.drawRect(
                    CONTENT_X, y, CONTENT_X + CONTENT_W, y + 1.5f,
                    paint(withAlpha(AndroidColor.WHITE, 22), 1f)
                )
            }
        }
        y += 52f

        // Receipt-reference QR on a white plate (black modules + quiet
        // zone stay scannable; it is not a payment QR and is labelled so).
        val plateX = (w - QR_PLATE) / 2f
        val plate = RectF(plateX, y, plateX + QR_PLATE, y + QR_PLATE)
        canvas.drawRoundRect(
            RectF(plate.left, plate.top + 12f, plate.right, plate.bottom + 12f),
            36f, 36f, paint(withAlpha(AndroidColor.BLACK, 70), 1f)
        )
        canvas.drawRoundRect(plate, 36f, 36f, paint(AndroidColor.WHITE, 1f))
        val qr = generateQrBitmap(model.qrPayload, 640)
        if (qr != null) {
            val inset = 30f
            canvas.drawBitmap(
                qr, null,
                RectF(plate.left + inset, plate.top + inset, plate.right - inset, plate.bottom - inset),
                Paint(Paint.FILTER_BITMAP_FLAG)
            )
        } else {
            // QR encode failed: the reference itself, never a fake code.
            val refPaint = paint(NAVY, 34f, bold = true, align = Paint.Align.CENTER, mono = true)
            val refLines = wrap(model.reference, QR_PLATE - 56f, refPaint)
            drawLines(
                canvas, refLines, w / 2f,
                y + (QR_PLATE - refLines.size * 44f) / 2f, refPaint, 44f
            )
        }
        y += QR_PLATE + 28f
        drawLines(
            canvas, plan.qrLabelLines, w / 2f, y,
            paint(MUTED, 30f, align = Paint.Align.CENTER), 40f
        )
        y += plan.qrLabelLines.size * 40f + 48f

        // Honest footer.
        gradientDivider(canvas, y)
        y += 36f
        val footerPaint = paint(MUTED, 32f)
        plan.footerWrapped.forEach { lines ->
            drawLines(canvas, lines, CONTENT_X, y, footerPaint, 42f)
            y += lines.size * 42f
        }
        return h
    }
}
