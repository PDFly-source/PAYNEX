package com.paynex.owner.ui.screens

import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.ScreenshotOcr
import com.paynex.owner.VerifyIntentCore
import com.paynex.owner.ui.theme.LocalPaynexColors
import kotlinx.coroutines.launch

private fun rupeesToMinor(text: String): Long? =
    text.trim().replace(",", "").toDoubleOrNull()
        ?.takeIf { it > 0 }?.let { Math.round(it * 100) }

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
        "Screenshot / UTR auto-confirm",
        "Exact amount + unique 12-digit UTR + payee match • bank_verified stays No"
    ) {
        ToggleRow(
            "Auto-confirm screenshot/UTR",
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

    SectionCard("Verify a payment", "Pick the pending order, paste UTR or upload screenshot") {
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
        Field15(utr, { utr = it.filter { ch -> ch.isDigit() }.take(12) },
            "12-digit UTR", keyboardType = KeyboardType.Number)
        Spacer(Modifier.height(10.dp))
        Field15(amount, { amount = it }, "Exact amount paid (₹)",
            keyboardType = KeyboardType.Decimal)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Verify UTR", {
            vm.submitVerifyPayment(
                selectedOrderId.ifBlank { null }, utr, rupeesToMinor(amount), ocrFields
            )
        }, Modifier.fillMaxWidth())
        Spacer(Modifier.height(10.dp))
        GhostSmallButton("Pick payment screenshot (on-device OCR)", {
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
 * Merchant Intent Mode: verified merchant/business VPA + MCC + orgid.
 * Personal-VPA intent is NPCI-blocked and cannot be overridden; this
 * is the real no-block route. Setup guide + ₹1 test intent included.
 */
@Composable
fun MerchantIntentSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val settings = state.settings

    var enabled by remember(settings.merchantIntentEnabled) {
        mutableStateOf(settings.merchantIntentEnabled)
    }
    var vpa by remember(settings.merchantVpa) { mutableStateOf(settings.merchantVpa) }
    var name by remember(settings.merchantName) { mutableStateOf(settings.merchantName) }
    var mcc by remember(settings.merchantMcc) { mutableStateOf(settings.merchantMcc) }
    var orgid by remember(settings.merchantOrgid) { mutableStateOf(settings.merchantOrgid) }
    var provider by remember(settings.merchantProvider) {
        mutableStateOf(settings.merchantProvider.ifBlank { "paytm" })
    }
    var attested by remember(settings.merchantVerifiedAttested) {
        mutableStateOf(settings.merchantVerifiedAttested)
    }

    LaunchedEffect(Unit) { vm.syncVerifyIntentSettings() }

    SectionCard("Merchant Intent Mode", "No-block UPI intent with your merchant VPA") {
        InfoBanner15(VerifyIntentCore.MERCHANT_INTENT_NOTICE, c.pending)
        Spacer(Modifier.height(10.dp))
        Text(
            when {
                settings.merchantModeActive ->
                    "Status: ON — new live checkout/Collect orders use merchant VPA " +
                        "${settings.merchantVpa} (Open UPI App primary, QR fallback)."
                settings.merchantConfigured ->
                    "Status: configured but OFF — personal QR-first is active."
                else ->
                    "Status: not configured — personal QR-first is active " +
                        "(Open UPI App may be blocked for personal VPA)."
            },
            fontSize = 13.sp, color = c.textPrimary, fontWeight = FontWeight.SemiBold
        )
        if (settings.merchantLastTestStatus.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Text("Last test: ${settings.merchantLastTestStatus} (owner-reported)",
                fontSize = 12.sp, color = c.textMuted)
        }
    }

    SectionCard("Setup guide — free merchant UPI", "Paytm / PhonePe / Google Pay Business") {
        VerifyIntentCore.MERCHANT_SETUP_GUIDE.forEach { (title, body) ->
            Text(title, fontSize = 14.sp, color = c.textPrimary, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(4.dp))
            Text(body, fontSize = 13.sp, color = c.textSecondary)
            Spacer(Modifier.height(12.dp))
        }
    }

    SectionCard("Merchant account", "From your business app / merchant QR (mc=, orgid=)") {
        ChipRow15(
            listOf(
                "paytm" to "Paytm Business",
                "phonepe" to "PhonePe Business",
                "gpay" to "Google Pay Business",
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
            Field15(orgid, { orgid = it.trim() }, "orgid (recommended)",
                Modifier.weight(1f))
        }
        Spacer(Modifier.height(10.dp))
        ToggleRow(
            "This is my verified merchant/business account",
            "PAYNEX cannot verify the VPA with NPCI — your attestation is recorded",
            attested, { attested = it }
        )
        Divider15()
        ToggleRow(
            "Enable Merchant Intent Mode",
            "Checkout/Collect use merchant VPA; OFF = personal QR-first",
            enabled, { enabled = it }
        )
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save merchant settings", {
            if (enabled && (vpa.isBlank() || name.isBlank() || mcc.length != 4)) {
                vm.showInfo("Merchant VPA, business name and 4-digit MCC are required to enable")
            } else {
                vm.saveMerchantIntent(enabled, vpa, name, mcc, orgid, provider, attested)
            }
        }, Modifier.fillMaxWidth())
    }

    SectionCard("Test intent (₹1)", "Pay from a DIFFERENT account/app — self-pay proves nothing") {
        PrimarySmallButton("Create ₹1 test intent", { vm.merchantTestIntent() },
            Modifier.fillMaxWidth())
        if (state.stage15.merchantTestIntent.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            GhostSmallButton("Open UPI app (test ₹1)", {
                try {
                    context.startActivity(
                        Intent(Intent.ACTION_VIEW, Uri.parse(state.stage15.merchantTestIntent))
                    )
                } catch (e: Exception) {
                    vm.showInfo("No UPI app opened the test intent: ${e.message}")
                }
            }, Modifier.fillMaxWidth())
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GhostSmallButton("Success", { vm.reportMerchantTestResult("success") },
                    Modifier.weight(1f))
                GhostSmallButton("Failed", { vm.reportMerchantTestResult("failed") },
                    Modifier.weight(1f))
                GhostSmallButton("Blocked", { vm.reportMerchantTestResult("blocked") },
                    Modifier.weight(1f))
            }
        }
        if (state.stage15.merchantStatusText.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            Text(state.stage15.merchantStatusText, fontSize = 13.sp, color = c.textSecondary)
        }
        Spacer(Modifier.height(8.dp))
        Text(
            "Even with a merchant VPA, the payer app/bank can decline for limits, risk " +
                "checks or self-payment. QR + copy UPI ID stay as fallback on checkout.",
            fontSize = 12.sp, color = c.textMuted
        )
    }
}
