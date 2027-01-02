package com.paynex.owner.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.DiscoveredUpiApp
import com.paynex.owner.OwnerCore
import com.paynex.owner.UpiApps
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.QrCodeCard
import com.paynex.owner.ui.components.PaymentSuccessOverlay
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import java.util.UUID
import kotlinx.coroutines.delay

@Composable
fun CollectScreen(
    state: OwnerUiState,
    vm: com.paynex.owner.OwnerViewModel
) {
    val onCreateOrder = vm::createCollectOrder
    val onCreateLink = vm::createShareableLink
    val onClearActive = vm::clearActiveCollect
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var amountInput by remember { mutableStateOf("5") }
    var noteInput by remember { mutableStateOf("") }
    var expiryMinutes by remember { mutableIntStateOf(30) }
    // One idempotency key per distinct create intent. It MUST rotate whenever
    // any payload field (amount / note / expiry) changes, and after a create
    // succeeds, otherwise the server either replays the old order (same key +
    // same payload, so a second identical ₹5 never creates a new order) or
    // rejects with 409 (same key + different payload, e.g. note-only edit).
    var activeIdemKey by remember { mutableStateOf(UUID.randomUUID().toString()) }

    val activeOrder = state.activeCollectOrder

    // Successful create (or returning with an active order): the key that
    // produced it is spent, so the next form submit always uses a fresh key.
    LaunchedEffect(activeOrder?.id) {
        if (activeOrder != null) activeIdemKey = UUID.randomUUID().toString()
    }

    // Live status: poll while pending so an auto-confirm flips this
    // screen to Confirmed without leaving/reopening the app.
    LaunchedEffect(activeOrder?.id, activeOrder?.status) {
        while (activeOrder != null &&
            activeOrder.status in listOf("pending", "observed_paid")
        ) {
            delay(3000)
            vm.pollActiveCollectOrder()
        }
    }

    // Premium success celebration on a real pending -> confirmed flip
    // while this screen is open (not replayed for an already-confirmed
    // order when the screen is reopened).
    var showSuccess by remember { mutableStateOf(false) }
    var previousStatus by remember(activeOrder?.id) { mutableStateOf(activeOrder?.status) }
    LaunchedEffect(activeOrder?.id, activeOrder?.status) {
        val now = activeOrder?.status
        if (previousStatus in listOf("pending", "observed_paid") && now == "confirmed") {
            showSuccess = true
        }
        if (now != null) previousStatus = now
    }

    // Open-UPI chooser + return-without-payment fallback.
    var showUpiChooser by remember { mutableStateOf(false) }
    var showQrSendSheet by remember { mutableStateOf(false) }
    var showUpiFallback by remember { mutableStateOf(false) }
    var awaitingUpiReturn by remember { mutableStateOf(false) }
    var leftAppForUpi by remember { mutableStateOf(false) }
    LaunchedEffect(activeOrder?.status) {
        if (activeOrder?.status == "confirmed") showUpiFallback = false
    }
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, activeOrder?.id) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> if (awaitingUpiReturn) leftAppForUpi = true
                Lifecycle.Event.ON_RESUME -> {
                    if (awaitingUpiReturn && leftAppForUpi) {
                        awaitingUpiReturn = false
                        leftAppForUpi = false
                        // Poll at once; if still unpaid, instant fallback.
                        // If the poll flips to confirmed, the success
                        // overlay replaces the fallback automatically.
                        vm.pollActiveCollectOrder()
                        if (activeOrder?.status != "confirmed") showUpiFallback = true
                    }
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    fun launchUpi(intentUri: String, app: DiscoveredUpiApp? = null) {
        awaitingUpiReturn = true
        leftAppForUpi = false
        fun tryStart(intent: Intent): Boolean =
            runCatching { context.startActivity(intent) }.isSuccess
        // 1) Direct to the tapped app (package, then exact component).
        // 2) Instantly the system chooser — it is authoritative and
        //    lists every handler Android knows, so a direct-launch
        //    failure never dead-ends. A bare launch intent is never
        //    used: it would open the app without the payment details.
        val launched = when {
            app == null -> tryStart(
                Intent.createChooser(
                    Intent(Intent.ACTION_VIEW, Uri.parse(intentUri)), "Pay with UPI"
                )
            )
            tryStart(Intent(Intent.ACTION_VIEW, Uri.parse(intentUri)).setPackage(app.packageName)) -> true
            app.component != null && tryStart(
                Intent(Intent.ACTION_VIEW, Uri.parse(intentUri)).setComponent(app.component)
            ) -> true
            else -> tryStart(
                Intent.createChooser(
                    Intent(Intent.ACTION_VIEW, Uri.parse(intentUri)), "Pay with UPI"
                )
            )
        }
        if (!launched) {
            awaitingUpiReturn = false
            showUpiChooser = false
            showUpiFallback = true
            vm.showInfo("No UPI app could open that request — it may be blocked. Scan or save/share the QR, or copy the UPI ID and exact amount.")
        } else {
            showUpiChooser = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap) // HTML main
    ) {
        if (activeOrder == null) {
            StaggerIn(0) {
                PaynexHeroCard {
                    Eyebrow("Collect via Personal UPI", c.accentCyan)
                    Spacer(Modifier.height(8.dp))
                    Text("Create Tracked Order", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
                    Spacer(Modifier.height(8.dp))
                    Surface(
                        shape = PaynexTokens.RadiusPill,
                        color = c.glassFill,
                        border = BorderStroke(1.dp, c.glassBorder)
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(7.dp)
                                    .clip(CircleShape)
                                    .background(c.confirmed)
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                "Payee: ${state.profile.payeeName} (${state.profile.upiId})",
                                style = MaterialTheme.typography.bodyMedium,
                                color = c.textSecondary,
                                maxLines = 1
                            )
                        }
                    }
                    Spacer(Modifier.height(20.dp))

                    Eyebrow("Amount", c.textMuted)
                    Spacer(Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        listOf("1" to "₹1", "5" to "₹5", "9" to "₹9", "10" to "₹10", "50" to "₹50", "100" to "₹100")
                            .forEach { (amt, label) ->
                                FilterChip(
                                    selected = amountInput == amt,
                                    onClick = {
                                        if (amountInput != amt) {
                                            amountInput = amt
                                            activeIdemKey = UUID.randomUUID().toString()
                                        }
                                    },
                                    label = { Text(label, fontWeight = FontWeight.Bold) },
                                    colors = paynexChipColors(),
                                    border = paynexChipBorder(amountInput == amt)
                                )
                            }
                    }
                    Spacer(Modifier.height(12.dp))

                    OutlinedTextField(
                        value = amountInput,
                        onValueChange = {
                            if (it != amountInput) {
                                amountInput = it
                                activeIdemKey = UUID.randomUUID().toString()
                            }
                        },
                        label = { Text("Amount (INR)") },
                        prefix = { Text("₹ ", color = c.accentCyan, fontWeight = FontWeight.Bold) },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        singleLine = true,
                        shape = PaynexTokens.RadiusButton,
                        colors = paynexFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(12.dp))

                    OutlinedTextField(
                        value = noteInput,
                        onValueChange = {
                            if (it != noteInput) {
                                noteInput = it
                                // Note is part of the create payload: rotate so a
                                // note-only edit is a new intent, not a 409.
                                activeIdemKey = UUID.randomUUID().toString()
                            }
                        },
                        label = { Text("Note (optional)") },
                        singleLine = true,
                        shape = PaynexTokens.RadiusButton,
                        colors = paynexFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        listOf("Payment", "Fees", "Order payment").forEach { template ->
                            FilterChip(
                                selected = noteInput == template,
                                onClick = {
                                    if (noteInput != template) {
                                        noteInput = template
                                        activeIdemKey = UUID.randomUUID().toString()
                                    }
                                },
                                label = { Text(template) },
                                colors = paynexChipColors(),
                                border = paynexChipBorder(noteInput == template)
                            )
                        }
                    }
                    Spacer(Modifier.height(16.dp))

                    Eyebrow("Order Expiry", c.textMuted)
                    Spacer(Modifier.height(8.dp))
                    // Segmented control with sliding-style selected thumb
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(PaynexTokens.RadiusPill)
                            .background(c.glassFill)
                            .border(1.dp, c.glassBorder, PaynexTokens.RadiusPill)
                            .padding(4.dp),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        listOf(15, 30, 60).forEach { mins ->
                            val selected = expiryMinutes == mins
                            val thumb by animateColorAsState(
                                targetValue = if (selected) c.accentCyan.copy(alpha = 0.28f)
                                else c.glassFill.copy(alpha = 0f),
                                animationSpec = tween(220),
                                label = "expiryThumb"
                            )
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(PaynexTokens.RadiusPill)
                                    .background(thumb)
                                    .border(
                                        1.dp,
                                        if (selected) c.accentCyan.copy(alpha = 0.7f) else c.glassFill.copy(alpha = 0f),
                                        PaynexTokens.RadiusPill
                                    )
                                    .clickable {
                                        if (expiryMinutes != mins) {
                                            expiryMinutes = mins
                                            // Expiry is part of the payload too.
                                            activeIdemKey = UUID.randomUUID().toString()
                                        }
                                    }
                                    .padding(vertical = 10.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    "${mins}m",
                                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                                    color = if (selected) c.textPrimary else c.textMuted
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))

                    // Live exact-pay preview (preview only; order is created on tap)
                    val previewMinor = amountInput.toDoubleOrNull()
                        ?.takeIf { it > 0 }
                        ?.let { Math.round(it * 100) }
                    Surface(
                        shape = PaynexTokens.RadiusButton,
                        color = c.glassFill,
                        border = BorderStroke(1.dp, c.glassBorder),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Eyebrow("Exact payable preview", c.textMuted)
                            Spacer(Modifier.height(4.dp))
                            Text(
                                if (previewMinor != null) OwnerCore.formatMinor(previewMinor)
                                else "Enter a valid amount",
                                style = MaterialTheme.typography.titleLarge,
                                color = if (previewMinor != null) c.textPrimary else c.pending
                            )
                            Text(
                                "Payer pays this exact amount to your UPI • zero paise offset • expires in ${expiryMinutes}m • Bank verified: No",
                                fontSize = 12.sp,
                                color = c.textMuted
                            )
                        }
                    }
                    Spacer(Modifier.height(20.dp))

                    PaynexPrimaryButton(
                        text = "Create Tracked Order & QR",
                        onClick = { onCreateOrder(amountInput, noteInput, expiryMinutes, activeIdemKey) },
                        loading = state.loading
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedButton(
                        onClick = { onCreateLink(amountInput, noteInput, expiryMinutes, UUID.randomUUID().toString()) },
                        enabled = !state.loading,
                        shape = PaynexTokens.RadiusButton,
                        border = BorderStroke(1.dp, c.accentCyan.copy(alpha = 0.55f)),
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = c.accentCyan),
                        modifier = Modifier.fillMaxWidth().height(52.dp)
                    ) {
                        Text("Create Shareable Payment Link", fontWeight = FontWeight.Bold)
                    }
                }
            }

            if (!state.activeCollectLinkUrl.isNullOrBlank()) {
                StaggerIn(1) {
                    PaynexSolidCard {
                        Eyebrow("Payment Link Ready", c.confirmed)
                        Spacer(Modifier.height(6.dp))
                        Text(state.activeCollectLinkUrl, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
                        Spacer(Modifier.height(12.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = { copyText(context, "PAYNEX Link", state.activeCollectLinkUrl) },
                                shape = PaynexTokens.RadiusButton,
                                modifier = Modifier.weight(1f).height(48.dp)
                            ) { Text("Copy Link") }
                            OutlinedButton(
                                onClick = { shareText(context, state.activeCollectLinkUrl) },
                                shape = PaynexTokens.RadiusButton,
                                border = BorderStroke(1.dp, c.glassBorder),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                                modifier = Modifier.weight(1f).height(48.dp)
                            ) { Text("Share") }
                        }
                    }
                }
            }
        } else {
            // Active tracked order QR & UPI Intent screen
            StaggerIn(0) {
                PaynexHeroCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(activeOrder.reference, style = MaterialTheme.typography.titleMedium, color = c.textSecondary)
                        StatusPill(activeOrder.status, activeOrder.autoConfirmed)
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(
                        OwnerCore.formatMinor(activeOrder.payableAmountMinor),
                        style = MaterialTheme.typography.displaySmall,
                        color = c.textPrimary
                    )
                    Text(
                        "Payee: ${state.profile.payeeName} • ${state.profile.upiId}",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textSecondary
                    )
                    if (activeOrder.expiresAt.isNotBlank()) {
                        Text(
                            "Expires: ${OwnerCore.formatIst(activeOrder.expiresAt)}",
                            fontSize = 12.sp,
                            color = c.textMuted
                        )
                    }
                    Spacer(Modifier.height(16.dp))
                    if (activeOrder.status != "confirmed") {
                        Eyebrow("1. Scan QR to pay (recommended)", c.confirmed)
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Scan with any UPI app. On this phone, save or share the QR " +
                                "image and open it from your UPI app's Scan \u2192 gallery option.",
                            fontSize = 12.sp, color = c.textMuted
                        )
                        Spacer(Modifier.height(12.dp))
                    }

                    // QR stays solid white/black; only the frame outside it is glass.
                    val qrScale = remember(activeOrder.id) { Animatable(0.92f) }
                    LaunchedEffect(activeOrder.id) {
                        qrScale.animateTo(1f, spring(dampingRatio = 0.85f, stiffness = 420f))
                    }
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        Box(
                            modifier = Modifier
                                .graphicsLayer {
                                    scaleX = qrScale.value
                                    scaleY = qrScale.value
                                    alpha = ((qrScale.value - 0.92f) / 0.08f).coerceIn(0f, 1f)
                                }
                                .clip(PaynexTokens.RadiusHero)
                                .background(c.glassFill)
                                .border(1.dp, c.accentCyan.copy(alpha = 0.35f), PaynexTokens.RadiusHero)
                                .padding(10.dp)
                        ) {
                            QrCodeCard(payload = activeOrder.upiIntent)
                        }
                    }
                    Spacer(Modifier.height(16.dp))

                    // Screenshot/UTR verify DIRECTLY under the QR
                    // (owner report 2027-01-02: not visible — it only
                    // lived in More). Renders only for pending live orders.
                    ScreenshotUtrVerifyCard(state = state, vm = vm, order = activeOrder)
                    if (activeOrder.status == "pending" ||
                        activeOrder.status == "observed_paid"
                    ) Spacer(Modifier.height(16.dp))

                    when (activeOrder.status) {
                        "observed_paid" -> HonestBanner(
                            "Observed paid — waiting: 1) notification first (instant), " +
                                "2) UTR if it fails, 3) screenshot if UTR has a problem. " +
                                "Bank verified: No.",
                            c.observed
                        )
                        "confirmed" -> HonestBanner(
                            if (activeOrder.confirmationLabel.isNotBlank()) {
                                activeOrder.confirmationLabel + ". Bank verified: No."
                            } else if (activeOrder.autoConfirmed) {
                                "Auto-confirmed • Notification matched. Bank verified: No."
                            } else {
                                "Confirmed by owner. Bank verified: No."
                            },
                            c.confirmed
                        )
                        else -> HonestBanner(
                            if (activeOrder.isMerchantOrder)
                                "Merchant payment • Bank verified: No • Exact amount. " +
                                    "Open UPI App is the primary route; QR is fallback. " +
                                    "Auto-confirms on notification or screenshot/UTR match."
                            else
                                "Bank verified: No • Exact amount. Waiting: 1) Paytm/Slice " +
                                    "notification first (instant), 2) UTR above only if it " +
                                    "fails, 3) screenshot only if UTR has a problem.",
                            c.pending
                        )
                    }
                    Spacer(Modifier.height(16.dp))

                    if (activeOrder.status == "confirmed") {
                        PaynexPrimaryButton(
                            text = "Share Receipt",
                            onClick = {
                                if (!com.paynex.owner.ShareExport.shareReceiptImage(
                                        context, activeOrder, state.settings,
                                        state.profile.payeeName, state.profile.upiId
                                    )
                                ) vm.showInfo("Could not create receipt image")
                            }
                        )
                    } else {
                        // Primary: QR image actions (device-proven scan path).
                        fun qrBitmap() = com.paynex.owner.ShareExport.qrCardBitmap(
                            activeOrder.upiIntent, state.settings.qrCardTitle,
                            activeOrder.payableAmountMinor, state.profile.payeeName,
                            state.profile.upiId, state.settings.qrCardFooter,
                            state.settings.qrShowAmount
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = {
                                    val bmp = qrBitmap()
                                    vm.showInfo(
                                        if (bmp != null && com.paynex.owner.ShareExport
                                                .saveBitmapToGallery(
                                                    context, bmp,
                                                    "paynex-qr-${activeOrder.reference}.png"
                                                )
                                        ) "QR saved to Pictures/PAYNEX — open it from your UPI app's Scan \u2192 gallery"
                                        else "Could not save QR"
                                    )
                                },
                                shape = PaynexTokens.RadiusButton,
                                modifier = Modifier.weight(1f).height(52.dp)
                            ) { Text("Save QR", fontWeight = FontWeight.Bold) }
                            Button(
                                onClick = {
                                    val bmp = qrBitmap()
                                    if (bmp == null || !com.paynex.owner.ShareExport.shareBitmap(
                                            context, bmp,
                                            "paynex-qr-${activeOrder.reference}.png", "Share QR"
                                        )
                                    ) vm.showInfo("Could not create QR image")
                                },
                                shape = PaynexTokens.RadiusButton,
                                modifier = Modifier.weight(1f).height(52.dp)
                            ) { Text("Share QR", fontWeight = FontWeight.Bold) }
                        }
                        Spacer(Modifier.height(10.dp))
                        OutlinedButton(
                            onClick = { showQrSendSheet = true },
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.accentCyan.copy(alpha = 0.55f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.accentCyan),
                            modifier = Modifier.fillMaxWidth().height(52.dp)
                        ) { Text("Send QR to a UPI App", fontWeight = FontWeight.Bold) }
                        Spacer(Modifier.height(16.dp))

                        // Primary alternative: copy UPI ID + exact amount.
                        Eyebrow("2. Or copy and pay manually", c.accentCyan)
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedButton(
                                onClick = {
                                    copyText(context, "UPI ID",
                                        if (activeOrder.isMerchantOrder &&
                                            state.settings.merchantVpa.isNotBlank())
                                            state.settings.merchantVpa
                                        else state.profile.upiId)
                                    vm.showInfo("UPI ID copied")
                                },
                                shape = PaynexTokens.RadiusButton,
                                border = BorderStroke(1.dp, c.glassBorder),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                                modifier = Modifier.weight(1f).height(52.dp)
                            ) { Text("Copy UPI ID") }
                            OutlinedButton(
                                onClick = {
                                    copyText(
                                        context, "Amount",
                                        "%.2f".format(
                                            java.util.Locale.US,
                                            activeOrder.payableAmountMinor / 100.0
                                        )
                                    )
                                    vm.showInfo("Exact amount copied")
                                },
                                shape = PaynexTokens.RadiusButton,
                                border = BorderStroke(1.dp, c.glassBorder),
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                                modifier = Modifier.weight(1f).height(52.dp)
                            ) {
                                Text(
                                    "Copy " + OwnerCore.formatMinor(activeOrder.payableAmountMinor)
                                )
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        Text(
                            OwnerCore.mobilePaymentGuidance(
                                state.profile.upiId, state.profile.payeeName,
                                activeOrder.payableAmountMinor
                            ),
                            fontSize = 12.sp, color = c.textMuted
                        )
                        Spacer(Modifier.height(16.dp))

                        // Secondary only: app-to-app intent may be blocked
                        // (NPCI P2P-intent rule / Paytm UPI Risk Policy).
                        OutlinedButton(
                            onClick = { showUpiChooser = true },
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.glassBorder),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textSecondary),
                            modifier = Modifier.fillMaxWidth().height(52.dp)
                        ) {
                            Text(
                                if (activeOrder.isMerchantOrder)
                                    "Open UPI App (merchant payment)"
                                else
                                    "3. " + OwnerCore.UPI_INTENT_MAY_BE_BLOCKED_LABEL,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        Spacer(Modifier.height(8.dp))
                        Text(
                            if (activeOrder.isMerchantOrder)
                                "Merchant intent (pa/pn/mc/tr/tn/am/cu/mode) to your " +
                                    "verified merchant VPA — the no-block route. Payer " +
                                    "app/bank can still decline for limits/risk/self-pay."
                            else OwnerCore.UPI_INTENT_NOTICE,
                            fontSize = 12.sp, color = c.textMuted
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                    TextButton(
                        onClick = {
                            // Fresh key so an identical next order (e.g. ₹5 again)
                            // creates a new order instead of replaying this one.
                            activeIdemKey = UUID.randomUUID().toString()
                            onClearActive()
                        },
                        modifier = Modifier.align(Alignment.CenterHorizontally).defaultMinSize(minHeight = 48.dp)
                    ) {
                        Text("Create Another Order", color = c.accentCyan, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        PosSection(state = state, vm = vm)
    }

    if (activeOrder != null && showSuccess && activeOrder.status == "confirmed") {
        PaymentSuccessOverlay(
            amountMinor = activeOrder.payableAmountMinor,
            autoConfirmed = activeOrder.autoConfirmed,
            reference = activeOrder.reference,
            onDismiss = { showSuccess = false }
        )
    }
    if (activeOrder != null && showQrSendSheet && activeOrder.status != "confirmed") {
        QrSendToAppSheet(
            intentUri = activeOrder.upiIntent,
            learnedOrder = vm.learnedAppOrder(),
            onDismiss = { showQrSendSheet = false },
            onSend = { app ->
                showQrSendSheet = false
                val bmp = com.paynex.owner.ShareExport.qrCardBitmap(
                    activeOrder.upiIntent, state.settings.qrCardTitle,
                    activeOrder.payableAmountMinor, state.profile.payeeName,
                    state.profile.upiId, state.settings.qrCardFooter,
                    state.settings.qrShowAmount
                )
                val sent = bmp != null && com.paynex.owner.ShareExport.shareBitmapToPackage(
                    context, bmp, "paynex-qr-${activeOrder.reference}.png", app.packageName
                )
                if (!sent) {
                    vm.showInfo(
                        "${app.label} could not receive the QR image. " +
                            "Use Save QR, then open it from the app's Scan \u2192 gallery."
                    )
                }
            }
        )
    }
    if (activeOrder != null && showUpiChooser) {
        UpiAppChooserSheet(
            order = activeOrder,
            upiId = state.profile.upiId,
            payeeName = state.profile.payeeName,
            learnedOrder = vm.learnedAppOrder(),
            onDismiss = { showUpiChooser = false },
            onLaunch = { intentUri, app -> launchUpi(intentUri, app) }
        )
    }
    if (activeOrder != null && showUpiFallback && activeOrder.status != "confirmed") {
        UpiFallbackSheet(
            order = activeOrder,
            upiId = state.profile.upiId,
            payeeName = state.profile.payeeName,
            qrCardTitle = state.settings.qrCardTitle,
            qrCardFooter = state.settings.qrCardFooter,
            qrShowAmount = state.settings.qrShowAmount,
            onDismiss = { showUpiFallback = false },
            onTryAnotherApp = { showUpiFallback = false; showUpiChooser = true },
            onInfo = { vm.showInfo(it) }
        )
    }
}

@Composable
private fun Eyebrow(text: String, color: androidx.compose.ui.graphics.Color) {
    Text(
        text = text.uppercase(),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        letterSpacing = 1.2.sp,
        color = color
    )
}

@Composable
private fun HonestBanner(text: String, tint: androidx.compose.ui.graphics.Color) {
    Surface(
        shape = PaynexTokens.RadiusButton,
        color = tint.copy(alpha = 0.12f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.4f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(
            text,
            fontSize = 12.sp,
            color = tint,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
        )
    }
}

@Composable
private fun paynexChipColors() = run {
    val c = LocalPaynexColors.current
    FilterChipDefaults.filterChipColors(
        containerColor = c.glassFill,
        labelColor = c.textSecondary,
        selectedContainerColor = c.accentCyan.copy(alpha = 0.24f),
        selectedLabelColor = c.textPrimary
    )
}

@Composable
private fun paynexChipBorder(selected: Boolean): BorderStroke {
    val c = LocalPaynexColors.current
    return FilterChipDefaults.filterChipBorder(
        enabled = true,
        selected = selected,
        borderColor = c.glassBorder,
        selectedBorderColor = c.accentCyan
    )
}

@Composable
private fun paynexFieldColors(): TextFieldColors {
    val c = LocalPaynexColors.current
    return OutlinedTextFieldDefaults.colors(
        focusedBorderColor = c.accentCyan,
        unfocusedBorderColor = c.glassBorder,
        focusedLabelColor = c.accentCyan,
        unfocusedLabelColor = c.textMuted,
        focusedTextColor = c.textPrimary,
        unfocusedTextColor = c.textPrimary,
        cursorColor = c.accentCyan,
        focusedContainerColor = c.glassFill,
        unfocusedContainerColor = c.glassFill
    )
}

@Composable
private fun StaggerIn(index: Int, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay(index * 45L)
        progress.animateTo(1f, tween(320, easing = FastOutSlowInEasing))
    }
    Box(
        modifier = modifier.graphicsLayer {
            alpha = progress.value
            translationY = (1f - progress.value) * 18.dp.toPx()
        }
    ) { content() }
}

private fun copyText(context: Context, label: String, value: String) {
    val cb = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    cb.setPrimaryClip(ClipData.newPlainText(label, value))
}

private fun shareText(context: Context, value: String) {
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, value)
    }
    context.startActivity(Intent.createChooser(intent, "Share PAYNEX"))
}


// ================= POS (dynamic QR, presets, kiosk) =================

@androidx.compose.runtime.Composable
private fun PosSection(state: OwnerUiState, vm: com.paynex.owner.OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = androidx.compose.ui.platform.LocalContext.current
    var posAmount by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf("") }
    var presetLabel by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf("") }
    var kiosk by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    val active = state.settings.activeUpi(state.profile.upiId, state.profile.payeeName)
    val minor = OwnerCore.parseAmountToMinor(posAmount)
    val merchantPos = state.settings.merchantModeActive
    val posPayeeName = if (merchantPos) state.settings.merchantName else active.payeeName
    val posUpiId = if (merchantPos) state.settings.merchantVpa else active.upiId
    val payload = if (minor != null && OwnerCore.isValidUpiId(posUpiId)) {
        runCatching {
            if (merchantPos) {
                com.paynex.owner.VerifyIntentCore.buildMerchantUpiIntent(
                    posUpiId, posPayeeName, minor,
                    "PNXPOS" + System.currentTimeMillis().toString().takeLast(10),
                    state.settings.merchantMcc,
                    state.settings.merchantOrgid.ifBlank { null },
                    "PAYNEX POS",
                    state.settings.merchantSign.ifBlank { null },
                    channel = "qr"
                )
            } else {
                OwnerCore.buildUpiIntent(active.upiId, active.payeeName, minor, "PAYNEX-POS")
            }
        }.getOrNull()
    } else null

    PaynexSolidCard {
        Eyebrow("POS • Dynamic QR", c.accentCyan)
        Spacer(Modifier.height(6.dp))
        Text(
            "Instant counter QR for $posPayeeName ($posUpiId)" +
                (if (merchantPos) " • Merchant Intent Mode. " else ". ") +
                "Dynamic QR is untracked — use Create Tracked Order above for auto-confirm matching.",
            fontSize = 12.sp, color = c.textMuted
        )
        Spacer(Modifier.height(12.dp))
        if (state.settings.presets.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                state.settings.presets.forEach { preset ->
                    FilterChip(
                        selected = minor == preset.amountMinor,
                        onClick = { posAmount = (preset.amountMinor / 100.0).let {
                            if (preset.amountMinor % 100L == 0L) (preset.amountMinor / 100).toString()
                            else "%.2f".format(it)
                        } },
                        label = { Text("${preset.label} ${OwnerCore.formatMinor(preset.amountMinor)}") },
                        colors = paynexChipColors(),
                        border = paynexChipBorder(minor == preset.amountMinor)
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        OutlinedTextField(
            value = posAmount,
            onValueChange = { posAmount = it },
            label = { Text("POS amount (INR)") },
            prefix = { Text("₹ ", color = c.accentCyan, fontWeight = FontWeight.Bold) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            singleLine = true,
            shape = PaynexTokens.RadiusButton,
            colors = paynexFieldColors(),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(12.dp))
        if (payload != null && minor != null) {
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                QrCodeCard(payload = payload)
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "${state.settings.qrCardTitle} • ${OwnerCore.formatMinor(minor)} • $posPayeeName",
                fontSize = 13.sp, color = c.textSecondary,
                modifier = Modifier.align(Alignment.CenterHorizontally)
            )
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GhostSmallButton("Kiosk mode", { kiosk = true }, Modifier.weight(1f))
                GhostSmallButton("Share QR", {
                    val bmp = com.paynex.owner.ShareExport.qrCardBitmap(
                        payload, state.settings.qrCardTitle, minor, active.payeeName, active.upiId,
                        state.settings.qrCardFooter, state.settings.qrShowAmount
                    )
                    if (bmp == null || !com.paynex.owner.ShareExport.shareBitmap(context, bmp, "paynex-pos-qr.png", "Share QR"))
                        vm.showInfo("Could not create QR image")
                }, Modifier.weight(1f))
                GhostSmallButton("Save QR", {
                    val bmp = com.paynex.owner.ShareExport.qrCardBitmap(
                        payload, state.settings.qrCardTitle, minor, active.payeeName, active.upiId,
                        state.settings.qrCardFooter, state.settings.qrShowAmount
                    )
                    vm.showInfo(
                        if (bmp != null && com.paynex.owner.ShareExport.saveBitmapToGallery(context, bmp, "paynex-pos-qr.png"))
                            "QR saved to Pictures/PAYNEX" else "Could not save QR"
                    )
                }, Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            var showPosSend by remember(payload) { mutableStateOf(false) }
            GhostSmallButton("Send QR to a UPI App", { showPosSend = true }, Modifier.fillMaxWidth())
            Text(
                if (merchantPos)
                    "Merchant QR/intent to your verified merchant VPA — the no-block route."
                else
                    "Scan QR is the reliable way to pay. App-to-app requests to a personal " +
                        "UPI ID may be blocked (NPCI rule since 1 April 2024).",
                fontSize = 11.sp, color = c.textMuted
            )
            if (showPosSend) {
                QrSendToAppSheet(
                    intentUri = payload,
                    learnedOrder = vm.learnedAppOrder(),
                    onDismiss = { showPosSend = false },
                    onSend = { app ->
                        showPosSend = false
                        val bmp = com.paynex.owner.ShareExport.qrCardBitmap(
                            payload, state.settings.qrCardTitle, minor,
                            active.payeeName, active.upiId,
                            state.settings.qrCardFooter, state.settings.qrShowAmount
                        )
                        val sent = bmp != null &&
                            com.paynex.owner.ShareExport.shareBitmapToPackage(
                                context, bmp, "paynex-pos-qr.png", app.packageName
                            )
                        if (!sent) {
                            vm.showInfo(
                                "${app.label} could not receive the QR image. " +
                                    "Use Save QR, then open it from the app's Scan \u2192 gallery."
                            )
                        }
                    }
                )
            }
        } else {
            Text("Enter an amount to generate the dynamic QR instantly.",
                fontSize = 13.sp, color = c.textMuted)
        }
        Spacer(Modifier.height(14.dp))
        HorizontalDivider(color = c.glassBorder)
        Spacer(Modifier.height(12.dp))
        Eyebrow("Presets", c.textMuted)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = presetLabel,
                onValueChange = { presetLabel = it },
                label = { Text("Preset label") },
                singleLine = true,
                shape = PaynexTokens.RadiusButton,
                colors = paynexFieldColors(),
                modifier = Modifier.weight(1f)
            )
            GhostSmallButton("Save preset", {
                if (minor == null) vm.reportError("Enter a POS amount first")
                else {
                    val preset = com.paynex.owner.PosPreset(
                        UUID.randomUUID().toString(),
                        presetLabel.ifBlank { "Preset" }, minor, ""
                    )
                    vm.updateSettings { it.copy(presets = it.presets + preset) }
                    presetLabel = ""
                    vm.showInfo("Preset saved")
                }
            })
        }
        state.settings.presets.forEach { preset ->
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text("${preset.label} • ${OwnerCore.formatMinor(preset.amountMinor)}",
                    style = MaterialTheme.typography.bodyMedium, color = c.textPrimary,
                    modifier = Modifier.weight(1f))
                TextButton(onClick = {
                    vm.updateSettings { it.copy(presets = it.presets.filter { p -> p.id != preset.id }) }
                }) { Text("Delete", color = c.error) }
            }
        }
    }

    if (kiosk && payload != null && minor != null) {
        KioskDialog(
            payload = payload,
            amountMinor = minor,
            payeeName = active.payeeName,
            upiId = active.upiId,
            title = state.settings.qrCardTitle,
            onClose = { kiosk = false }
        )
    }
}

@androidx.compose.runtime.Composable
private fun KioskDialog(
    payload: String,
    amountMinor: Long,
    payeeName: String,
    upiId: String,
    title: String,
    onClose: () -> Unit
) {
    val c = LocalPaynexColors.current
    val context = androidx.compose.ui.platform.LocalContext.current
    // Fullscreen + max brightness + keep-screen-on while kiosk is open;
    // everything is restored on close/dispose.
    androidx.compose.runtime.DisposableEffect(Unit) {
        val activity = generateSequence(context) {
            (it as? android.content.ContextWrapper)?.baseContext
        }.filterIsInstance<android.app.Activity>().firstOrNull()
        val window = activity?.window
        val oldBrightness = window?.attributes?.screenBrightness ?: -1f
        if (window != null) {
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            window.attributes = window.attributes.apply { screenBrightness = 1.0f }
            androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
                .hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
        }
        onDispose {
            if (window != null) {
                window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                window.attributes = window.attributes.apply { screenBrightness = oldBrightness }
                androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
                    .show(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            }
        }
    }
    androidx.compose.ui.window.Dialog(
        onDismissRequest = onClose,
        properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier.fillMaxSize().background(c.bg),
            contentAlignment = Alignment.Center
        ) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.padding(24.dp)
            ) {
                Text("PAYNEX ONE", style = MaterialTheme.typography.titleLarge,
                    color = c.textPrimary, fontWeight = FontWeight.ExtraBold)
                Spacer(Modifier.height(6.dp))
                Text(title, style = MaterialTheme.typography.titleMedium, color = c.accentCyan)
                Spacer(Modifier.height(20.dp))
                QrCodeCard(payload = payload)
                Spacer(Modifier.height(20.dp))
                Text(OwnerCore.formatMinor(amountMinor),
                    style = MaterialTheme.typography.displaySmall, color = c.confirmed,
                    fontWeight = FontWeight.ExtraBold)
                Spacer(Modifier.height(6.dp))
                Text("$payeeName • $upiId", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
                Spacer(Modifier.height(28.dp))
                GhostSmallButton("Exit kiosk", onClose)
            }
        }
    }
}


/**
 * Send the QR image straight to one chosen UPI app. Apps that support
 * it open the image in their QR scanner (gallery-scan); others may
 * only show the image — the copy says so and points at Save QR +
 * Scan \u2192 gallery instead of promising it works everywhere.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QrSendToAppSheet(
    intentUri: String,
    learnedOrder: List<String> = emptyList(),
    onDismiss: () -> Unit,
    onSend: (DiscoveredUpiApp) -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val apps = remember(intentUri) {
        runCatching { UpiApps.discover(context, intentUri, learnedOrder) }.getOrElse { emptyList() }
    }
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = c.surface,
        contentColor = c.textPrimary
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                "Send QR to a UPI app",
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold
            )
            Text(
                "Choose your UPI app. Where the app supports it, the QR image opens " +
                    "in its scanner. If it only shows the image, use Save QR and open " +
                    "it from the app's Scan \u2192 gallery option instead.",
                fontSize = 13.sp, color = c.textSecondary
            )
            if (apps.isEmpty()) {
                HonestBanner(
                    "PAYNEX could not list a UPI app here. Use Save QR, then open the " +
                        "saved image from your UPI app's Scan \u2192 gallery option, or " +
                        "share the QR and pick your app in the share sheet.",
                    c.pending
                )
            } else {
                apps.forEach { app ->
                    Surface(
                        shape = PaynexTokens.RadiusButton,
                        color = c.glassFill,
                        border = BorderStroke(1.dp, c.glassBorder),
                        modifier = Modifier.fillMaxWidth().clickable { onSend(app) }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            if (app.icon != null) {
                                Image(
                                    bitmap = app.icon.asImageBitmap(),
                                    contentDescription = app.label,
                                    modifier = Modifier.size(36.dp).clip(PaynexTokens.RadiusButton)
                                )
                                Spacer(Modifier.width(12.dp))
                            }
                            Text(
                                app.label,
                                fontWeight = FontWeight.Bold, color = c.textPrimary,
                                modifier = Modifier.weight(1f)
                            )
                            Text("\u203a", color = c.accentCyan, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}

// ================= Open UPI App chooser + fallback =================

/**
 * In-app UPI app chooser: installed UPI apps from [UpiApps.discover]
 * (intent queries + known-package fallback, so installed apps are
 * listed even when an intent query misses them) × intent variants
 * (no-name first/recommended, then with-name, then minimal; never
 * tr/tn). The system chooser button is always offered — Android's
 * chooser is authoritative. This whole path is secondary and may be
 * blocked (NPCI P2P-intent rule since 1 Apr 2024; Paytm UPI Risk
 * Policy) — the copy says so plainly; no variant is guaranteed.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun UpiAppChooserSheet(
    order: com.paynex.owner.OrderUi,
    upiId: String,
    payeeName: String,
    learnedOrder: List<String> = emptyList(),
    onDismiss: () -> Unit,
    onLaunch: (String, DiscoveredUpiApp?) -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val variants = remember(order.id, upiId, payeeName) {
        if (OwnerCore.isValidUpiId(upiId) && payeeName.isNotBlank()) {
            runCatching {
                OwnerCore.buildUpiOpenVariants(upiId, payeeName, order.payableAmountMinor)
            }.getOrElse { OwnerCore.upiOpenVariantsFromIntent(order.upiIntent) }
        } else {
            OwnerCore.upiOpenVariantsFromIntent(order.upiIntent)
        }
    }
    var selectedVariantId by remember(order.id) { mutableStateOf(variants.first().id) }
    val selected = variants.firstOrNull { it.id == selectedVariantId } ?: variants.first()
    val apps = remember(selected.intent) {
        runCatching { UpiApps.discover(context, selected.intent, learnedOrder) }
            .getOrElse { emptyList() }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = c.surface,
        contentColor = c.textPrimary
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                "Pay ${OwnerCore.formatMinor(order.payableAmountMinor)} with (may be blocked)",
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold
            )
            HonestBanner(OwnerCore.UPI_INTENT_NOTICE, c.pending)
            Text(
                "To $payeeName • $upiId. Exact amount — do not change it.",
                fontSize = 13.sp, color = c.textSecondary
            )
            Eyebrow("Payment request type", c.textMuted)
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                variants.forEach { variant ->
                    FilterChip(
                        selected = variant.id == selectedVariantId,
                        onClick = { selectedVariantId = variant.id },
                        label = { Text(variant.label, fontWeight = FontWeight.Bold) },
                        colors = paynexChipColors(),
                        border = paynexChipBorder(variant.id == selectedVariantId)
                    )
                }
            }
            Text(selected.hint, fontSize = 12.sp, color = c.textMuted)
            if (apps.isEmpty()) {
                // Truly zero after intent queries AND the known-package
                // fallback. Never claim no UPI app exists — Android's
                // system chooser is authoritative, so offer it first.
                PaynexPrimaryButton(
                    text = "All UPI apps (system chooser)",
                    onClick = { onLaunch(selected.intent, null) }
                )
                HonestBanner(
                    "PAYNEX could not list a UPI app here. Use the system chooser " +
                        "above — it shows every UPI app Android finds. You can also scan " +
                        "the QR with any UPI app, or copy the UPI ID and exact amount.",
                    c.pending
                )
            } else {
                apps.forEach { app ->
                    Surface(
                        shape = PaynexTokens.RadiusButton,
                        color = c.glassFill,
                        border = BorderStroke(1.dp, c.glassBorder),
                        modifier = Modifier.fillMaxWidth()
                            .clickable { onLaunch(selected.intent, app) }
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            if (app.icon != null) {
                                Image(
                                    bitmap = app.icon.asImageBitmap(),
                                    contentDescription = app.label,
                                    modifier = Modifier.size(36.dp).clip(PaynexTokens.RadiusButton)
                                )
                                Spacer(Modifier.width(12.dp))
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    app.label +
                                        if (com.paynex.owner.UpiApps.isRecommended(app.packageName)) {
                                            "  •  Bank UPI app"
                                        } else "",
                                    fontWeight = FontWeight.Bold, color = c.textPrimary
                                )
                                if (app.isWallet) {
                                    Text(
                                        "Wallet app — may decline paying a personal UPI ID " +
                                            "(its own security rule; PAYNEX cannot override it). " +
                                            "QR scan above is the reliable way.",
                                        fontSize = 11.sp, color = c.pending
                                    )
                                } else if (!app.canHandleIntent) {
                                    Text(
                                        "Installed — if it does not pre-fill, the system " +
                                            "chooser opens instantly",
                                        fontSize = 11.sp, color = c.textMuted
                                    )
                                }
                            }
                            Text("›", color = c.accentCyan, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                PaynexPrimaryButton(
                    text = "All UPI apps (system chooser)",
                    onClick = { onLaunch(selected.intent, null) }
                )
            }
            Text(
                "If your app declines, scan or save/share the QR instead, or copy the " +
                    "UPI ID and exact amount. " + OwnerCore.mobilePaymentGuidance(
                        upiId, payeeName, order.payableAmountMinor
                    ),
                fontSize = 12.sp, color = c.textMuted
            )
            Spacer(Modifier.height(12.dp))
        }
    }
}

/**
 * Instant fallback when the payer returns from a UPI app without the
 * order confirming: QR share/scan, copy UPI ID + exact amount,
 * try another app/variant, honest guidance.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun UpiFallbackSheet(
    order: com.paynex.owner.OrderUi,
    upiId: String,
    payeeName: String,
    qrCardTitle: String,
    qrCardFooter: String,
    qrShowAmount: Boolean,
    onDismiss: () -> Unit,
    onTryAnotherApp: () -> Unit,
    onInfo: (String) -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val amountText = "%.2f".format(java.util.Locale.US, order.payableAmountMinor / 100.0)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = c.surface,
        contentColor = c.textPrimary
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                "Payment not completed yet?",
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.ExtraBold
            )
            HonestBanner(
                "App-to-app requests to a personal UPI ID may be blocked: since " +
                    "1 April 2024 NPCI does not allow them, and Paytm and other apps " +
                    "decline under their UPI Risk Policy. PAYNEX cannot override your " +
                    "app or bank, and no app request is guaranteed. The ways below work.",
                c.pending
            )
            Text(
                "1. Scan QR to pay (recommended) — with any UPI app, another phone works too. " +
                    "On this phone, save or share the QR image and open it from your UPI " +
                    "app's Scan \u2192 gallery option.",
                fontSize = 13.sp, color = c.textSecondary
            )
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                QrCodeCard(payload = order.upiIntent)
            }
            Text(
                "${OwnerCore.formatMinor(order.payableAmountMinor)} • $payeeName • $upiId",
                fontSize = 13.sp, color = c.textSecondary,
                modifier = Modifier.align(Alignment.CenterHorizontally)
            )
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = { copyText(context, "UPI ID", upiId); onInfo("UPI ID copied") },
                    shape = PaynexTokens.RadiusButton,
                    border = BorderStroke(1.dp, c.glassBorder),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                    modifier = Modifier.weight(1f).height(50.dp)
                ) { Text("Copy UPI ID") }
                OutlinedButton(
                    onClick = { copyText(context, "Amount", amountText); onInfo("Exact amount copied") },
                    shape = PaynexTokens.RadiusButton,
                    border = BorderStroke(1.dp, c.glassBorder),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                    modifier = Modifier.weight(1f).height(50.dp)
                ) { Text("Copy ₹$amountText") }
            }
            fun fallbackQrBitmap() = com.paynex.owner.ShareExport.qrCardBitmap(
                order.upiIntent, qrCardTitle, order.payableAmountMinor,
                payeeName, upiId, qrCardFooter, qrShowAmount
            )
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = {
                        val bmp = fallbackQrBitmap()
                        onInfo(
                            if (bmp != null && com.paynex.owner.ShareExport.saveBitmapToGallery(
                                    context, bmp, "paynex-qr-${order.reference}.png"
                                )
                            ) "QR saved to Pictures/PAYNEX — open it from your UPI app's Scan \u2192 gallery"
                            else "Could not save QR"
                        )
                    },
                    shape = PaynexTokens.RadiusButton,
                    modifier = Modifier.weight(1f).height(50.dp)
                ) { Text("Save QR", fontWeight = FontWeight.Bold) }
                Button(
                    onClick = {
                        val bmp = fallbackQrBitmap()
                        if (bmp == null || !com.paynex.owner.ShareExport.shareBitmap(
                                context, bmp, "paynex-qr-${order.reference}.png", "Share QR"
                            )
                        ) onInfo("Could not create QR image")
                    },
                    shape = PaynexTokens.RadiusButton,
                    modifier = Modifier.weight(1f).height(50.dp)
                ) { Text("Share QR", fontWeight = FontWeight.Bold) }
            }
            var showFallbackSend by remember(order.id) { mutableStateOf(false) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(
                    onClick = { showFallbackSend = true },
                    shape = PaynexTokens.RadiusButton,
                    border = BorderStroke(1.dp, c.accentCyan.copy(alpha = 0.55f)),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.accentCyan),
                    modifier = Modifier.weight(1f).height(50.dp)
                ) { Text("Send QR to a UPI App") }
                OutlinedButton(
                    onClick = {
                        copyText(context, "PAYNEX payment", "$upiId\n$amountText")
                        onInfo("UPI ID + exact amount copied")
                    },
                    shape = PaynexTokens.RadiusButton,
                    border = BorderStroke(1.dp, c.glassBorder),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                    modifier = Modifier.weight(1f).height(50.dp)
                ) { Text("Copy Both") }
            }
            if (showFallbackSend) {
                QrSendToAppSheet(
                    intentUri = order.upiIntent,
                    onDismiss = { showFallbackSend = false },
                    onSend = { app ->
                        showFallbackSend = false
                        val bmp = fallbackQrBitmap()
                        val sent = bmp != null &&
                            com.paynex.owner.ShareExport.shareBitmapToPackage(
                                context, bmp, "paynex-qr-${order.reference}.png",
                                app.packageName
                            )
                        if (!sent) {
                            onInfo(
                                "${app.label} could not receive the QR image. " +
                                    "Use Save QR, then open it from the app's Scan \u2192 gallery."
                            )
                        }
                    }
                )
            }
            Text(
                OwnerCore.mobilePaymentGuidance(upiId, payeeName, order.payableAmountMinor),
                fontSize = 12.sp, color = c.textMuted
            )
            OutlinedButton(
                onClick = onTryAnotherApp,
                shape = PaynexTokens.RadiusButton,
                border = BorderStroke(1.dp, c.glassBorder),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textSecondary),
                modifier = Modifier.fillMaxWidth().height(50.dp)
            ) {
                Text(
                    "3. " + OwnerCore.UPI_INTENT_MAY_BE_BLOCKED_LABEL,
                    fontWeight = FontWeight.Bold
                )
            }
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.CenterHorizontally).defaultMinSize(minHeight = 48.dp)
            ) { Text("I already paid — waiting for confirmation", color = c.accentCyan, fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(12.dp))
        }
    }
}
