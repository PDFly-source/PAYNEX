package com.paynex.owner.ui.screens

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.MerchantQrScanner
import com.paynex.owner.ScreenshotOcr
import com.paynex.owner.UpiApps
import com.paynex.owner.VerifyIntentCore
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.launch

private fun rupeesToMinor(text: String): Long? =
    text.trim().replace(",", "").toDoubleOrNull()
        ?.takeIf { it > 0 }?.let { Math.round(it * 100) }


/**
 * Prominent per-order screenshot/UTR verify card (owner report
 * 2027-01-02: the option was not visible). Shown DIRECTLY under the
 * QR on Collect's active order and at the top of Order Detail —
 * never only buried in More. Paste a 12-digit UTR and it auto-matches;
 * pick a screenshot and on-device OCR extracts UTR/amount/payee and
 * auto-matches. Exact amount + unique UTR + payee auto-confirms as
 * "Auto-confirmed • Screenshot/UTR matched", bank_verified=false.
 */
@Composable
fun ScreenshotUtrVerifyCard(state: OwnerUiState, vm: OwnerViewModel, order: OrderUi) {
    if (order.mode != "live" ||
        (order.status != "pending" && order.status != "observed_paid")
    ) return
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var utr by remember(order.id) { mutableStateOf("") }
    var amount by remember(order.id, order.payableAmountMinor) {
        mutableStateOf(String.format(java.util.Locale.US, "%.2f", order.payableAmountMinor / 100.0))
    }
    var ocrFields by remember(order.id) { mutableStateOf<VerifyIntentCore.OcrFields?>(null) }
    var ocrBitmapBase64 by remember(order.id) { mutableStateOf<Pair<String, String>?>(null) }
    var ocrStatus by remember(order.id) { mutableStateOf("") }
    var lastAutoUtr by remember(order.id) { mutableStateOf("") }

    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        ocrStatus = "Reading screenshot on-device (ML Kit OCR)…"
        scope.launch {
            try {
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("Could not read the selected image")
                val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    ?: throw IllegalStateException("Selected file is not a readable image")
                val (_, fields) = ScreenshotOcr.extractFields(bitmap)
                ocrFields = fields
                val encoded = ScreenshotOcr.encodeForUpload(bitmap)
                ocrBitmapBase64 = encoded
                fields.utr?.let { utr = it }
                fields.amountMinor?.let {
                    amount = String.format(java.util.Locale.US, "%.2f", it / 100.0)
                }
                if (!fields.utr.isNullOrBlank() && !fields.failed && fields.success &&
                    fields.amountMinor != null &&
                    (!fields.payeeVpa.isNullOrBlank() || !fields.payeeName.isNullOrBlank())
                ) {
                    // Screenshot priority 3: OCR read UTR+amount+payee+
                    // success — auto-match right away, no extra tap.
                    ocrStatus = "OCR found UTR ${fields.utr} • amount " +
                        "${fields.amountMinor?.let { OwnerCore.formatMinor(it) } ?: "not found"} " +
                        "— auto-matching…"
                    lastAutoUtr = fields.utr.orEmpty()
                    vm.uploadScreenshotVerify(order.id, encoded.first, encoded.second, fields)
                } else {
                    ocrStatus = "OCR extracted: UTR ${fields.utr ?: "not found"} • amount " +
                        "${fields.amountMinor?.let { OwnerCore.formatMinor(it) } ?: "not found"} • " +
                        "payee ${fields.payeeVpa ?: fields.payeeName ?: "not found"}" +
                        (if (fields.failed) " • screenshot says payment FAILED" else "") +
                        ". Screenshot OCR incomplete — paste the 12-digit UTR (priority 2), " +
                        "or upload the screenshot for review (priority 3)."
                }
            } catch (e: Exception) {
                ocrStatus = "OCR failed: ${e.message}. You can still paste the 12-digit UTR."
            }
        }
    }

    PaynexSolidCard(
        modifier = Modifier.fillMaxWidth()
            .clip(PaynexTokens.RadiusCard)
            .background(c.confirmed.copy(alpha = 0.08f), PaynexTokens.RadiusCard)
            .border(BorderStroke(2.dp, c.confirmed.copy(alpha = 0.65f)), PaynexTokens.RadiusCard)
            .padding(2.dp)
    ) {
        Text(
            "1. Waiting for notification — instant",
            style = MaterialTheme.typography.titleLarge,
            color = c.confirmed, fontWeight = FontWeight.ExtraBold
        )
        Spacer(Modifier.height(4.dp))
        Text(
            VerifyIntentCore.VERIFICATION_WAITING_COPY +
                " This ${OwnerCore.formatMinor(order.payableAmountMinor)} order confirms " +
                "automatically when the credit notification matches — no UTR needed.",
            fontSize = 13.sp, color = c.textSecondary
        )
        Spacer(Modifier.height(10.dp))
        Text(
            "2. Notification didn't confirm? Paste UTR",
            fontWeight = FontWeight.ExtraBold, color = c.textPrimary
        )
        Spacer(Modifier.height(12.dp))
        Field15(
            utr,
            { value ->
                val digits = value.filter { it.isDigit() }.take(12)
                utr = digits
                if (digits.length == 12 && digits != lastAutoUtr) {
                    lastAutoUtr = digits
                    vm.submitVerifyPayment(order.id, digits, rupeesToMinor(amount), ocrFields)
                }
            },
            "Paste 12-digit UTR", keyboardType = KeyboardType.Number
        )
        Spacer(Modifier.height(10.dp))
        Field15(amount, { amount = it }, "Exact amount paid (₹)",
            keyboardType = KeyboardType.Decimal)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Verify — auto-match", {
            if (ocrBitmapBase64 != null) {
                val (type, base64) = ocrBitmapBase64!!
                val fields = (ocrFields ?: VerifyIntentCore.OcrFields())
                    .copy(utr = utr.ifBlank { ocrFields?.utr })
                vm.uploadScreenshotVerify(order.id, type, base64, fields)
            } else {
                vm.submitVerifyPayment(order.id, utr, rupeesToMinor(amount), ocrFields)
            }
        }, Modifier.fillMaxWidth())
        Spacer(Modifier.height(10.dp))
        Spacer(Modifier.height(12.dp))
        Text(
            "3. UTR problem? Upload screenshot",
            fontWeight = FontWeight.ExtraBold, color = c.textPrimary
        )
        Spacer(Modifier.height(6.dp))
        GhostSmallButton("📷 Upload payment screenshot (OCR auto-match)", {
            picker.launch("image/*")
        }, Modifier.fillMaxWidth())
        if (ocrStatus.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(ocrStatus, fontSize = 13.sp, color = c.textSecondary)
        }
        if (state.stage15.verifyResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15(state.stage15.verifyResult, c.confirmed)
        }
    }
}

/**
 * Screenshot/UTR verification: paste 12-digit UTR or pick a payment
 * screenshot (ML Kit on-device OCR extracts UTR/amount/payee/time).
 * Exact amount + unique UTR + payee match auto-confirms with label
 * "Auto-confirmed • Screenshot/UTR matched", bank_verified=false.
 */
@Composable
fun VerifyUtrSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val settings = state.settings
    val openOrders = (state.orders + state.dashboard.recentOrders)
        .distinctBy { it.id }
        .filter { it.mode == "live" && (it.status == "pending" || it.status == "observed_paid") }

    var selectedOrderId by remember { mutableStateOf("") }
    var utr by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }
    var ocrFields by remember { mutableStateOf<VerifyIntentCore.OcrFields?>(null) }
    var ocrBitmapBase64 by remember { mutableStateOf<Pair<String, String>?>(null) }
    var ocrStatus by remember { mutableStateOf("") }
    var lastAutoUtr by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        vm.syncVerifyIntentSettings()
        vm.loadVerifications()
    }
    LaunchedEffect(openOrders.map { it.id }) {
        if (selectedOrderId.isBlank() && openOrders.isNotEmpty()) {
            selectedOrderId = openOrders.first().id
            amount = String.format("%.2f", openOrders.first().payableAmountMinor / 100.0)
        }
    }

    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        ocrStatus = "Reading screenshot on-device (ML Kit OCR)…"
        scope.launch {
            try {
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("Could not read the selected image")
                val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    ?: throw IllegalStateException("Selected file is not a readable image")
                val (_, fields) = ScreenshotOcr.extractFields(bitmap)
                ocrFields = fields
                ocrBitmapBase64 = ScreenshotOcr.encodeForUpload(bitmap)
                fields.utr?.let { utr = it }
                fields.amountMinor?.let { amount = String.format("%.2f", it / 100.0) }
                ocrStatus = buildString {
                    append("OCR extracted: ")
                    append("UTR ${fields.utr ?: "not found"} • ")
                    append("amount ${fields.amountMinor?.let { OwnerCore.formatMinor(it) } ?: "not found"} • ")
                    append("payee ${fields.payeeVpa ?: fields.payeeName ?: "not found"}")
                    if (fields.failed) append(" • screenshot says payment FAILED")
                    append(". Check the fields, then verify.")
                }
            } catch (e: Exception) {
                ocrStatus = "OCR failed: ${e.message}. You can still type the 12-digit UTR."
            }
        }
    }

    SectionCard(
        "Verification priority: notification → UTR → screenshot",
        VerifyIntentCore.VERIFICATION_PRIORITY_NOTE
    ) {
        ToggleRow(
            "Auto-confirm UTR/screenshot (priority 2/3)",
            "ON by default — matches confirm automatically, no manual tap",
            settings.autoConfirmScreenshotUtrEnabled,
            { vm.setScreenshotUtrAutoConfirm(it) }
        )
        Spacer(Modifier.height(8.dp))
        InfoBanner15(VerifyIntentCore.SCREENSHOT_UTR_RISK_NOTE, c.pending)
        Spacer(Modifier.height(8.dp))
        Text(
            "Confirmed label: ${VerifyIntentCore.SCREENSHOT_UTR_LABEL}. Duplicate UTR is " +
                "blocked; amount/payee/time mismatch goes to review, never confirms.",
            fontSize = 12.sp, color = c.textMuted
        )
    }

    SectionCard("2. Paste UTR — only if notification fails",
        "Pick the pending order. Screenshot (priority 3) is below, only if the UTR has a problem.") {
        if (openOrders.isEmpty()) {
            Text(
                "No pending live orders loaded. Create a Collect/payment-link order first, " +
                    "or verify by exact amount + UTR below.",
                fontSize = 13.sp, color = c.textSecondary
            )
        } else {
            ChipRow15(
                openOrders.take(8).map {
                    it.id to "${it.reference.ifBlank { it.id.take(8) }} • ${OwnerCore.formatMinor(it.payableAmountMinor)}"
                },
                selectedOrderId
            ) { id ->
                selectedOrderId = id
                openOrders.firstOrNull { it.id == id }?.let {
                    amount = String.format("%.2f", it.payableAmountMinor / 100.0)
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        Field15(utr, { value ->
            val digits = value.filter { ch -> ch.isDigit() }.take(12)
            utr = digits
            if (digits.length == 12 && digits != lastAutoUtr) {
                lastAutoUtr = digits
                vm.submitVerifyPayment(
                    selectedOrderId.ifBlank { null }, digits, rupeesToMinor(amount), ocrFields
                )
            }
        }, "Paste 12-digit UTR", keyboardType = KeyboardType.Number)
        Spacer(Modifier.height(10.dp))
        Field15(amount, { amount = it }, "Exact amount paid (₹)",
            keyboardType = KeyboardType.Decimal)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Verify — auto-match", {
            vm.submitVerifyPayment(
                selectedOrderId.ifBlank { null }, utr, rupeesToMinor(amount), ocrFields
            )
        }, Modifier.fillMaxWidth())
        Spacer(Modifier.height(10.dp))
        Spacer(Modifier.height(12.dp))
        Text(
            "3. UTR problem? Upload screenshot",
            fontWeight = FontWeight.ExtraBold, color = c.textPrimary
        )
        Spacer(Modifier.height(6.dp))
        GhostSmallButton("📷 Upload payment screenshot (OCR auto-match)", {
            picker.launch("image/*")
        }, Modifier.fillMaxWidth())
        if (ocrStatus.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(ocrStatus, fontSize = 13.sp, color = c.textSecondary)
        }
        if (ocrBitmapBase64 != null && selectedOrderId.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            PrimarySmallButton("Upload screenshot + verify", {
                val (type, base64) = ocrBitmapBase64!!
                val fields = (ocrFields ?: VerifyIntentCore.OcrFields())
                    .copy(utr = utr.ifBlank { ocrFields?.utr })
                vm.uploadScreenshotVerify(selectedOrderId, type, base64, fields)
            }, Modifier.fillMaxWidth())
        }
        if (state.stage15.verifyResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15(state.stage15.verifyResult, c.confirmed)
        }
    }

    SectionCard(
        "Checkout screenshots waiting for OCR",
        "Uploaded at checkout without a typed UTR — OCR runs on this phone"
    ) {
        if (state.stage15.pendingScreenshots.isEmpty()) {
            Text("None waiting.", fontSize = 13.sp, color = c.textSecondary)
        } else {
            state.stage15.pendingScreenshots.forEach { shot ->
                Column {
                    Text(
                        "Order ${shot.orderId.take(8)} • ${shot.source.ifBlank { "checkout" }} • " +
                            shot.createdAt,
                        fontSize = 13.sp, color = c.textPrimary, fontWeight = FontWeight.SemiBold
                    )
                    Spacer(Modifier.height(6.dp))
                    GhostSmallButton("OCR + verify this screenshot", {
                        vm.ocrStoredScreenshot(shot.id, shot.orderId)
                    }, Modifier.fillMaxWidth())
                    Spacer(Modifier.height(10.dp))
                }
            }
        }
        GhostSmallButton("Refresh queue", { vm.loadVerifications() }, Modifier.fillMaxWidth())
    }
}

/**
 * No-business-UPI system first (owner's real setup): personal QR-first
 * + smart app routing test matrix. Merchant Intent Mode is OPTIONAL
 * future only — QR import / orgid / sign live here for that day.
 */
@Composable
fun MerchantIntentSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val settings = state.settings

    var enabled by remember(settings.merchantIntentEnabled) {
        mutableStateOf(settings.merchantIntentEnabled)
    }
    var vpa by remember(settings.merchantVpa) { mutableStateOf(settings.merchantVpa) }
    var name by remember(settings.merchantName) { mutableStateOf(settings.merchantName) }
    var mcc by remember(settings.merchantMcc) { mutableStateOf(settings.merchantMcc) }
    var orgid by remember(settings.merchantOrgid) { mutableStateOf(settings.merchantOrgid) }
    var sign by remember(settings.merchantSign) { mutableStateOf(settings.merchantSign) }
    var provider by remember(settings.merchantProvider) {
        mutableStateOf(settings.merchantProvider.ifBlank { "paytm" })
    }
    var attested by remember(settings.merchantVerifiedAttested) {
        mutableStateOf(settings.merchantVerifiedAttested)
    }
    var qrPaste by remember { mutableStateOf("") }
    var importStatus by remember { mutableStateOf("") }

    fun applyImport(result: VerifyIntentCore.MerchantQrImport) {
        if (result.canAutofill) {
            result.vpa?.let { vpa = it }
            result.name?.let { name = it }
            result.mcc?.let { mcc = it }
            orgid = result.orgid ?: ""
            // Signed static QR: warn, do not silently reuse the sign.
            sign = ""
            result.providerHint?.let { provider = it }
            importStatus = "Auto-filled from merchant QR" +
                (result.modeLabel?.let { " ($it)" } ?: "") +
                ". Check every field against your business app, then attest + save. " +
                result.warnings.joinToString(" ")
        } else {
            importStatus = result.warnings.joinToString(" ")
                .ifBlank { "That QR cannot be used for merchant mode." }
        }
    }

    val qrPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        importStatus = "Decoding QR on-device (ML Kit barcode)…"
        scope.launch {
            try {
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("Could not read the selected image")
                val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    ?: throw IllegalStateException("Selected file is not a readable image")
                val (payload, result) = MerchantQrScanner.importFromBitmap(bitmap)
                if (payload == null) {
                    importStatus = "No QR code found in that image. Use a clear, " +
                        "full-frame photo/screenshot of the merchant QR, or paste its text."
                } else applyImport(result)
            } catch (e: Exception) {
                importStatus = "QR decode failed: ${e.message}. Paste the QR text instead."
            }
        }
    }
    val qrCamera = rememberLauncherForActivityResult(
        ActivityResultContracts.TakePicturePreview()
    ) { bitmap ->
        if (bitmap == null) return@rememberLauncherForActivityResult
        importStatus = "Decoding camera QR on-device (ML Kit barcode)…"
        scope.launch {
            try {
                val (payload, result) = MerchantQrScanner.importFromBitmap(bitmap)
                if (payload == null) {
                    importStatus = "Camera photo had no readable QR (preview is low-res). " +
                        "Upload a screenshot/photo of the QR instead."
                } else applyImport(result)
            } catch (e: Exception) {
                importStatus = "QR decode failed: ${e.message}. Upload the QR image instead."
            }
        }
    }

    LaunchedEffect(Unit) { vm.syncVerifyIntentSettings() }

    SectionCard(
        "Your system: personal UPI, no business ID needed",
        "QR-first collection that works today"
    ) {
        InfoBanner15(VerifyIntentCore.MERCHANT_INTENT_NOTICE, c.confirmed)
        Spacer(Modifier.height(10.dp))
        VerifyIntentCore.PERSONAL_FIRST_GUIDE.forEach { (title, body) ->
            Text(title, fontSize = 14.sp, color = c.textPrimary, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(body, fontSize = 13.sp, color = c.textSecondary)
            Spacer(Modifier.height(12.dp))
        }
        Text(
            when {
                settings.merchantModeActive ->
                    "Merchant mode: ON (optional) — new orders use merchant VPA " +
                        "${settings.merchantVpa}, intent mode=04, QR mode=01."
                settings.merchantConfigured ->
                    "Merchant mode: configured but OFF — personal QR-first is active."
                else ->
                    "Merchant mode: not configured (not required) — personal QR-first is active."
            },
            fontSize = 13.sp, color = c.textPrimary, fontWeight = FontWeight.SemiBold
        )
    }

    // ---- Smart app routing: Rs1 test matrix per installed UPI app ----
    val records = vm.intentTestRecords()
    val summaries = VerifyIntentCore.summarizeIntentTests(records)
    val summaryByPackage = summaries.associateBy { it.appPackage }
    val installedApps = remember(state.stage15.merchantTestIntent, records.size) {
        runCatching {
            UpiApps.discover(
                context,
                state.stage15.merchantTestIntent.ifBlank { "upi://pay?pa=test@upi&am=1.00&cu=INR" },
                vm.learnedAppOrder()
            )
        }.getOrElse { emptyList() }
    }
    SectionCard(
        "Smart app routing — ₹1 intent test matrix",
        "Which apps accept your payment request, learned from your tests"
    ) {
        Text(
            "Create the ₹1 test, open it in each app below (pay from a DIFFERENT " +
                "account — self-pay is blocked and proves nothing), then mark the " +
                "result. Accepted apps move first in Collect/checkout choosers; " +
                "blocked apps go last. QR scan still works in every app.",
            fontSize = 13.sp, color = c.textSecondary
        )
        Spacer(Modifier.height(10.dp))
        PrimarySmallButton("Create ₹1 test intent", { vm.merchantTestIntent() },
            Modifier.fillMaxWidth())
        if (summaries.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(
                "Recommended order: " + summaries.joinToString(" → ") {
                    it.appLabel + when (it.lastStatus) {
                        "success" -> " ✓"; "blocked" -> " (blocked)"; else -> ""
                    }
                },
                fontSize = 13.sp, color = c.textPrimary, fontWeight = FontWeight.SemiBold
            )
        }
        if (state.stage15.merchantTestIntent.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            if (installedApps.isEmpty()) {
                Text("No UPI app found on this phone for the test intent.",
                    fontSize = 13.sp, color = c.textSecondary)
            }
            installedApps.forEach { app ->
                val summary = summaryByPackage[app.packageName]
                Text(
                    app.label + (summary?.let {
                        " — ✓${it.success} blocked ${it.blocked} failed ${it.failed}" +
                            " (last: ${it.lastStatus ?: "—"})"
                    } ?: " — not tested yet"),
                    fontSize = 13.sp, color = c.textPrimary, fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GhostSmallButton("Test ₹1", {
                        try {
                            context.startActivity(
                                Intent(Intent.ACTION_VIEW,
                                    Uri.parse(state.stage15.merchantTestIntent))
                                    .setPackage(app.packageName)
                            )
                        } catch (e: Exception) {
                            vm.showInfo("${app.label} could not open the test: ${e.message}")
                        }
                    }, Modifier.weight(1f))
                    GhostSmallButton("Success", {
                        vm.reportMerchantTestResult("success", app.packageName, app.label)
                    }, Modifier.weight(1f))
                    GhostSmallButton("Blocked", {
                        vm.reportMerchantTestResult("blocked", app.packageName, app.label)
                    }, Modifier.weight(1f))
                    GhostSmallButton("Failed", {
                        vm.reportMerchantTestResult("failed", app.packageName, app.label)
                    }, Modifier.weight(1f))
                }
                Spacer(Modifier.height(10.dp))
            }
        }
        if (state.stage15.merchantStatusText.isNotBlank()) {
            Text(state.stage15.merchantStatusText, fontSize = 13.sp, color = c.textSecondary)
        }
    }

    SectionCard(
        "Optional future: Merchant Intent Mode",
        "Only if you later get a business UPI ID — not required"
    ) {
        VerifyIntentCore.MERCHANT_SETUP_GUIDE.forEach { (title, body) ->
            Text(title, fontSize = 14.sp, color = c.textPrimary, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(body, fontSize = 13.sp, color = c.textSecondary)
            Spacer(Modifier.height(12.dp))
        }
    }

    SectionCard("Import merchant QR", "Scan / upload image (ML Kit) or paste QR text") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GhostSmallButton("Upload QR image", { qrPicker.launch("image/*") },
                Modifier.weight(1f))
            GhostSmallButton("Scan with camera", { qrCamera.launch(null) },
                Modifier.weight(1f))
        }
        Spacer(Modifier.height(10.dp))
        Field15(qrPaste, { qrPaste = it }, "Or paste merchant QR text (upi://pay?pa=…&mc=…)")
        Spacer(Modifier.height(10.dp))
        GhostSmallButton("Verify + auto-fill from pasted QR", {
            applyImport(VerifyIntentCore.parseMerchantQrPayload(qrPaste))
        }, Modifier.fillMaxWidth())
        if (importStatus.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(importStatus, fontSize = 13.sp, color = c.textSecondary)
        }
    }

    SectionCard("Merchant account", "From your business app / merchant QR (mc=, orgid=)") {
        ChipRow15(
            listOf(
                "paytm" to "Paytm Business",
                "phonepe" to "PhonePe Business",
                "gpay" to "Google Pay Business",
                "bharatpe" to "BharatPe",
                "other" to "Other"
            ),
            provider
        ) { provider = it }
        Spacer(Modifier.height(12.dp))
        Field15(vpa, { vpa = it.trim() }, "Merchant UPI ID (VPA), e.g. yourshop@paytm")
        Spacer(Modifier.height(10.dp))
        Field15(name, { name = it }, "Registered merchant / business name")
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Field15(mcc, { mcc = it.filter { ch -> ch.isDigit() }.take(4) },
                "MCC (4 digits)", Modifier.weight(1f), KeyboardType.Number)
            Field15(orgid, { orgid = it.trim() }, "orgid (optional, provider-issued)",
                Modifier.weight(1f))
        }
        Spacer(Modifier.height(10.dp))
        Field15(sign, { sign = it.trim() },
            "sign (optional — ONLY if provider issued it; never invent)")
        Spacer(Modifier.height(6.dp))
        Text(
            "Leave sign blank for normal merchant intent (mode=04). A provider " +
                "signature (mode=05) is computed per transaction; a copied static-QR " +
                "sign may fail. PAYNEX never generates orgid/sign.",
            fontSize = 12.sp, color = c.textMuted
        )
        Spacer(Modifier.height(10.dp))
        ToggleRow(
            "This is my verified merchant/business account",
            "PAYNEX cannot verify the VPA with NPCI — your attestation is recorded",
            attested, { attested = it }
        )
        Divider15()
        ToggleRow(
            "Enable Merchant Intent Mode",
            "Checkout/Collect use merchant VPA; OFF = personal QR-first (your system)",
            enabled, { enabled = it }
        )
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save merchant settings", {
            if (enabled && (vpa.isBlank() || name.isBlank() || mcc.length != 4)) {
                vm.showInfo("Merchant VPA, business name and 4-digit MCC are required to enable")
            } else {
                vm.saveMerchantIntent(enabled, vpa, name, mcc, orgid, provider, attested, sign)
            }
        }, Modifier.fillMaxWidth())
    }
}
