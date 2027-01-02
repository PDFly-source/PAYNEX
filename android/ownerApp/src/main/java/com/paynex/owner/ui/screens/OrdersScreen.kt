package com.paynex.owner.ui.screens

import android.graphics.BitmapFactory
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.ShareExport
import com.paynex.owner.Stage15Core
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

@Composable
fun OrdersScreen(state: OwnerUiState, vm: OwnerViewModel, onOpenSection: (MoreSection) -> Unit) {
    val c = LocalPaynexColors.current
    val selected = state.selectedOrder
    if (selected != null) {
        OrderDetailView(state = state, order = selected, vm = vm)
        return
    }
    var query by remember { mutableStateOf("") }
    var showArchived by remember { mutableStateOf(false) }
    val filtered = state.orders.filter { order ->
        (showArchived || !order.archived) && (
            query.isBlank() ||
                order.reference.contains(query, ignoreCase = true) ||
                order.note.contains(query, ignoreCase = true) ||
                order.customerName.contains(query, ignoreCase = true) ||
                order.customerRef.contains(query, ignoreCase = true) ||
                order.utrMasked.contains(query, ignoreCase = true) ||
                OwnerCore.formatMinor(order.payableAmountMinor).contains(query)
            )
    }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column {
            Eyebrow15("Tracked Orders", c.accentCyan)
            Spacer(Modifier.height(4.dp))
            Text(
                "${filtered.size} in this view • Auto-confirmed on notification match • Bank verified: No",
                style = MaterialTheme.typography.bodyMedium, color = c.textMuted
            )
        }

        Field15(query, { query = it }, "Search reference, note, customer, UTR, amount")
        ChipRow15(
            listOf(
                "all" to "All", "pending" to "Pending", "observed_paid" to "Observed Review",
                "confirmed" to "Confirmed", "rejected" to "Rejected",
                "expired" to "Expired", "cancelled" to "Cancelled"
            ),
            state.orderFilter
        ) { vm.setOrderFilter(it) }

        PaynexSolidCard {
            ToggleRow("Voice announcements", "Speak auto-confirm & review alerts",
                state.settings.ttsEnabled, { vm.updateSettings { s -> s.copy(ttsEnabled = it) } })
            Divider15()
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostSmallButton("Unmatched inbox (${state.stage15.unmatched.size})",
                    { onOpenSection(MoreSection.Unmatched) }, Modifier.weight(1f))
                GhostSmallButton("Customers", { onOpenSection(MoreSection.Customers) }, Modifier.weight(1f))
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostSmallButton("Archive expired", { vm.archiveAllExpired() }, Modifier.weight(1f))
                GhostSmallButton(if (showArchived) "Hide archived" else "Show archived",
                    { showArchived = !showArchived }, Modifier.weight(1f))
            }
        }

        if (filtered.isEmpty()) {
            PaynexSolidCard {
                Box(
                    modifier = Modifier.size(48.dp).clip(CircleShape)
                        .background(c.glassFill).border(1.dp, c.glassBorder, CircleShape),
                    contentAlignment = Alignment.Center
                ) { Icon(Icons.Rounded.Inbox, contentDescription = null, tint = c.accentCyan) }
                Spacer(Modifier.height(12.dp))
                Text("No orders in this view", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                Spacer(Modifier.height(4.dp))
                Text(
                    if (query.isNotBlank()) "No orders match \"$query\". Clear search or change filter."
                    else "Create a tracked order from the Collect tab.",
                    style = MaterialTheme.typography.bodyMedium, color = c.textMuted
                )
            }
        } else {
            filtered.forEach { order ->
                OrderCard(state = state, order = order, vm = vm)
            }
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun OrderCard(state: OwnerUiState, order: OrderUi, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    var nowTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(order.id, order.status) {
        if (order.status == "pending" || order.status == "observed_paid") {
            while (true) { delay(1000); nowTick++ }
        }
    }
    val countdown = remember(order.expiresAt, nowTick) { Stage15Core.countdownLabel(order.expiresAt) }
    val accepted = state.settings.acceptedFlags
    PaynexSolidCard(
        modifier = Modifier.clip(PaynexTokens.RadiusCard).clickable { vm.selectOrder(order) }
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier.size(40.dp).clip(CircleShape)
                    .background(c.glassFill).border(1.dp, c.glassBorder, CircleShape),
                contentAlignment = Alignment.Center
            ) { Text("₹", color = c.accentCyan, fontWeight = FontWeight.Bold, fontSize = 16.sp) }
            Spacer(Modifier.width(12.dp))
            // weight(1f) + min width: the long auto-confirm pill on the
            // right must never squeeze this column into a vertical
            // one-word-per-line strip (device screenshot 2027-01-02:
            // "PN/Pay/02/Jan/09:3/3/AM/IST"). Every line ellipsises.
            Column(modifier = Modifier.weight(1f).widthIn(min = 150.dp).padding(end = 8.dp)) {
                Text(order.reference.ifBlank { order.id }, style = MaterialTheme.typography.titleMedium,
                    color = c.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(order.note.ifBlank { order.customerName.ifBlank { "Personal UPI" } },
                    style = MaterialTheme.typography.bodyMedium, color = c.textSecondary,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                val created = OwnerCore.formatIst(order.createdAt)
                if (created.isNotBlank()) Text(created, fontSize = 11.sp, color = c.textMuted,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (countdown.isNotBlank() && (order.status == "pending" || order.status == "observed_paid")) {
                    Text("Expires: $countdown", fontSize = 11.sp,
                        color = if (countdown.startsWith("Expired")) c.error else c.pending,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (order.offsetPaise > 0) {
                    Text("Paise offset +${order.offsetPaise}p", fontSize = 11.sp, color = c.accentCyan,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Column(horizontalAlignment = Alignment.End,
                modifier = Modifier.widthIn(max = 168.dp)) {
                Text(OwnerCore.formatMinor(order.payableAmountMinor),
                    style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
                Spacer(Modifier.height(4.dp))
                StatusPill(order.status, order.autoConfirmed)
                if (order.archived) {
                    Spacer(Modifier.height(4.dp))
                    Badge15("Archived", c.textMuted)
                }
            }
            Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = c.textMuted,
                modifier = Modifier.size(20.dp))
        }

        val showDuplicate = order.duplicateFlag && "${order.id}:duplicate" !in accepted
        val showMismatch = order.mismatchFlag && "${order.id}:mismatch" !in accepted
        if (showDuplicate || showMismatch) {
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (showDuplicate) Badge15("⚠ Duplicate UTR", c.error)
                if (showMismatch) Badge15(
                    "⚠ Amount mismatch" + if (order.claimedAmountMinor > 0)
                        " (claimed ${OwnerCore.formatMinor(order.claimedAmountMinor)})" else "", c.pending)
            }
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (showDuplicate) GhostSmallButton("Accept duplicate",
                    { vm.acceptOrderFlag(order.id, "duplicate") }, Modifier.weight(1f))
                if (showMismatch) GhostSmallButton("Accept mismatch",
                    { vm.acceptOrderFlag(order.id, "mismatch") }, Modifier.weight(1f))
            }
        }

        if (order.status == "pending" || order.status == "observed_paid") {
            Spacer(Modifier.height(10.dp))
            Text(
                if (order.needsReview) "Review needed — manual fallback:"
                else "Waiting for notification match. Manual fallback:",
                fontSize = 12.sp, color = c.textMuted
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PrimarySmallButton("✓ Confirm received", { vm.quickConfirmOrder(order.id) },
                    Modifier.weight(1f), enabled = !state.loading)
                GhostSmallButton("Reject", { vm.quickRejectOrder(order.id) },
                    Modifier.weight(1f), tint = c.error)
                GhostSmallButton("+10m grace", { vm.extendOrder(order.id, 10) }, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun OrderDetailView(state: OwnerUiState, order: OrderUi, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var attested by remember(order.id) { mutableStateOf(false) }
    var utrInput by remember(order.id) { mutableStateOf("") }
    var rejectReason by remember(order.id) { mutableStateOf("") }
    var disputeInput by remember(order.id) { mutableStateOf(order.disputeNote) }
    var showScreenshot by remember { mutableStateOf(false) }
    var nowTick by remember { mutableIntStateOf(0) }
    LaunchedEffect(order.id) { while (true) { delay(1000); nowTick++ } }
    val countdown = remember(order.expiresAt, nowTick) { Stage15Core.countdownLabel(order.expiresAt) }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(shape = CircleShape, color = c.glassFill, border = BorderStroke(1.dp, c.glassBorder)) {
                IconButton(onClick = { vm.selectOrder(null) }) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back", tint = c.textPrimary)
                }
            }
            Spacer(Modifier.width(12.dp))
            Text("Order Detail", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
        }

        PaynexHeroCard {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically) {
                Text(order.reference.ifBlank { order.id }, style = MaterialTheme.typography.titleMedium,
                    color = c.textSecondary)
                StatusPill(order.status, order.autoConfirmed)
            }
            Spacer(Modifier.height(8.dp))
            Text(OwnerCore.formatMinor(order.payableAmountMinor),
                style = MaterialTheme.typography.displaySmall, color = c.textPrimary)
            if (order.baseAmountMinor > 0 && order.offsetPaise > 0) {
                Text("Base ${OwnerCore.formatMinor(order.baseAmountMinor)} + ${order.offsetPaise}p paise offset",
                    fontSize = 12.sp, color = c.accentCyan)
            }
            if (order.note.isNotBlank()) Text("Note: ${order.note}",
                style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            if (order.customerName.isNotBlank()) Text("Customer: ${order.customerName}",
                style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            if (order.utrMasked.isNotBlank()) Text("UTR: ${order.utrMasked}",
                style = MaterialTheme.typography.bodyMedium, color = c.accentCyan)
            if (order.appSource.isNotBlank()) Text("Source app: ${order.appSource}",
                style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            if (countdown.isNotBlank() && (order.status == "pending" || order.status == "observed_paid")) {
                Text("Expiry: $countdown (${OwnerCore.formatIst(order.expiresAt)})",
                    fontSize = 12.sp, color = c.pending)
            }
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Badge15("Bank verified: No", c.pending)
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { ShareExport.copyText(context, "Order Reference", order.reference) }) {
                    Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = c.accentCyan,
                        modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Copy reference", color = c.accentCyan)
                }
            }
            if (order.duplicateFlag || order.mismatchFlag) {
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (order.duplicateFlag) Badge15("⚠ Duplicate UTR", c.error)
                    if (order.mismatchFlag) Badge15("⚠ Amount mismatch", c.pending)
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (order.duplicateFlag) GhostSmallButton("Accept duplicate",
                        { vm.acceptOrderFlag(order.id, "duplicate") }, Modifier.weight(1f))
                    if (order.mismatchFlag) GhostSmallButton("Accept mismatch",
                        { vm.acceptOrderFlag(order.id, "mismatch") }, Modifier.weight(1f))
                }
            }
        }

        // Screenshot/UTR verify at the TOP of Order Detail (owner
        // report 2027-01-02: not visible — only an optional UTR field
        // in the manual-fallback card at the very bottom).
        ScreenshotUtrVerifyCard(state = state, vm = vm, order = order)

        PaynexSolidCard {
            Eyebrow15("Status Timeline", c.textMuted)
            Spacer(Modifier.height(10.dp))
            TimelineStep("Order created (Pending)",
                OwnerCore.formatIst(order.createdAt).ifBlank { "Created" }, true, isLast = false)
            TimelineStep("Notification observed",
                OwnerCore.formatIst(order.observedAt).ifBlank { "Awaiting notification match" },
                order.observedAt.isNotBlank() || order.status == "confirmed", isLast = false)
            TimelineStep(
                when {
                    order.confirmationLabel.isNotBlank() -> order.confirmationLabel
                    order.autoConfirmed -> "Auto-confirmed • Notification matched"
                    order.status == "rejected" -> "Rejected by owner"
                    order.status == "expired" -> "Expired"
                    else -> "Confirmed by owner (manual fallback)"
                },
                when (order.status) {
                    "confirmed" -> OwnerCore.formatIst(order.confirmedAt).ifBlank { "Confirmed" }
                    "rejected" -> order.rejectionReason.ifBlank { "Rejected" }
                    "expired" -> OwnerCore.formatIst(order.expiresAt).ifBlank { "Expired" }
                    else -> "Auto-confirms on notification match"
                },
                order.status == "confirmed" || order.status == "rejected" || order.status == "expired",
                isLast = true
            )
        }

        if (order.screenshotUrl.isNotBlank()) {
            PaynexSolidCard {
                Eyebrow15("Payer screenshot", c.accentCyan)
                Spacer(Modifier.height(10.dp))
                GhostSmallButton("View screenshot (pinch to zoom)", { showScreenshot = true },
                    Modifier.fillMaxWidth())
                Text("A screenshot is a claim, not proof. Confirmation still needs notification match or your check.",
                    fontSize = 12.sp, color = c.textMuted)
            }
        }

        PaynexSolidCard {
            Eyebrow15("Receipt", c.accentCyan)
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PrimarySmallButton("Share image", {
                    if (!ShareExport.shareReceiptImage(context, order, state.settings,
                            state.profile.payeeName, state.profile.upiId))
                        vm.showInfo("Could not create receipt image")
                }, Modifier.weight(1f))
                GhostSmallButton("Share PDF", {
                    if (!ShareExport.shareReceiptPdf(context, order, state.settings,
                            state.profile.payeeName, state.profile.upiId))
                        vm.showInfo("Could not create receipt PDF")
                }, Modifier.weight(1f))
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostSmallButton("Save image", {
                    vm.showInfo(if (ShareExport.saveReceiptToGallery(context, order, state.settings,
                            state.profile.payeeName, state.profile.upiId))
                        "Receipt saved to Pictures/PAYNEX" else "Could not save receipt")
                }, Modifier.weight(1f))
                GhostSmallButton(if (order.archived) "Unarchive" else "Archive",
                    { vm.archiveOrder(order.id, !order.archived) }, Modifier.weight(1f))
            }
        }

        PaynexSolidCard {
            Eyebrow15("Dispute note", c.pending)
            Spacer(Modifier.height(10.dp))
            Field15(disputeInput, { disputeInput = it }, "Dispute / follow-up note", singleLine = false)
            Spacer(Modifier.height(10.dp))
            GhostSmallButton("Save dispute note", { vm.saveDisputeNote(order.id, disputeInput) },
                Modifier.fillMaxWidth())
        }

        AnimatedVisibility(
            visible = order.status == "pending" || order.status == "observed_paid",
            enter = fadeIn(tween(320)) + slideInVertically(tween(320)) { it / 6 },
            exit = fadeOut(tween(180))
        ) {
            PaynexSolidCard {
                Eyebrow15("Manual fallback", c.accentCyan)
                Spacer(Modifier.height(8.dp))
                InfoBanner15(
                    if (order.needsReview)
                        "This payment needs review (mismatch/duplicate/ambiguous). Check your bank/UPI app, then confirm or reject."
                    else
                        "Happy path: this auto-confirms when the UPI notification matches. Use manual confirm only if the notification never arrives.",
                    if (order.needsReview) c.pending else c.observed
                )
                Spacer(Modifier.height(12.dp))
                Field15(utrInput, { utrInput = it }, "UTR / Reference (optional)")
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth().clip(PaynexTokens.RadiusButton)
                        .background(if (attested) c.confirmed.copy(alpha = 0.12f) else c.glassFill)
                        .border(1.dp, if (attested) c.confirmed.copy(alpha = 0.5f) else c.glassBorder,
                            PaynexTokens.RadiusButton)
                        .clickable { attested = !attested }
                        .padding(horizontal = 8.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Checkbox(
                        checked = attested,
                        onCheckedChange = { attested = it },
                        colors = CheckboxDefaults.colors(
                            checkedColor = c.confirmed, checkmarkColor = c.bg, uncheckedColor = c.textMuted
                        )
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("I checked my bank/UPI app and confirm I received this exact amount (Confirmed by owner, Bank verified: No).",
                        style = MaterialTheme.typography.bodyMedium, color = c.textPrimary)
                }
                Spacer(Modifier.height(12.dp))
                PaynexPrimaryButton(
                    text = "Confirm by owner (fallback)",
                    onClick = { vm.confirmSelectedOrder(order.id, attested, utrInput) },
                    enabled = attested,
                    loading = state.loading
                )
                Spacer(Modifier.height(10.dp))
                GhostSmallButton("Grace +10 minutes", { vm.extendOrder(order.id, 10) }, Modifier.fillMaxWidth())
                Spacer(Modifier.height(12.dp))
                Field15(rejectReason, { rejectReason = it }, "Rejection reason (if rejecting)")
                Spacer(Modifier.height(8.dp))
                GhostSmallButton("Reject Order", { vm.rejectSelectedOrder(order.id, rejectReason) },
                    Modifier.fillMaxWidth(), tint = c.error)
            }
        }
        Spacer(Modifier.height(16.dp))
    }

    if (showScreenshot) {
        ScreenshotViewerDialog(url = order.screenshotUrl, onDismiss = { showScreenshot = false })
    }
}

@Composable
private fun ScreenshotViewerDialog(url: String, onDismiss: () -> Unit) {
    var bitmap by remember(url) { mutableStateOf<android.graphics.Bitmap?>(null) }
    var error by remember(url) { mutableStateOf("") }
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    LaunchedEffect(url) {
        withContext(Dispatchers.IO) {
            try {
                val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15000; readTimeout = 15000
                }
                connection.inputStream.use { stream ->
                    bitmap = BitmapFactory.decodeStream(stream)
                }
                if (bitmap == null) error = "Could not decode screenshot image"
            } catch (e: Exception) {
                error = "Could not load screenshot: ${e.message}"
            }
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Payer screenshot") },
        text = {
            Column {
                val bmp = bitmap
                when {
                    bmp != null -> Box(
                        modifier = Modifier.fillMaxWidth().height(420.dp).clip(PaynexTokens.RadiusButton)
                            .background(ColorBlack)
                            .pointerInput(Unit) {
                                detectTransformGestures { _, pan, zoom, _ ->
                                    scale = (scale * zoom).coerceIn(1f, 5f)
                                    offset += pan
                                }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Image(
                            bitmap = bmp.asImageBitmap(),
                            contentDescription = "Payer payment screenshot",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize().graphicsLayer {
                                scaleX = scale; scaleY = scale
                                translationX = offset.x; translationY = offset.y
                            }
                        )
                    }
                    error.isNotBlank() -> Text(error)
                    else -> Text("Loading screenshot…")
                }
                Spacer(Modifier.height(8.dp))
                Text("Pinch to zoom • drag to pan • screenshot is a claim, not proof",
                    fontSize = 12.sp)
                TextButton(onClick = { scale = 1f; offset = Offset.Zero }) { Text("Reset zoom") }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } }
    )
}

private val ColorBlack = androidx.compose.ui.graphics.Color.Black

@Composable
private fun TimelineStep(title: String, detail: String, done: Boolean, isLast: Boolean) {
    val c = LocalPaynexColors.current
    Row(modifier = Modifier.fillMaxWidth()) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(
                imageVector = if (done) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked,
                contentDescription = null,
                tint = if (done) c.confirmed else c.textMuted,
                modifier = Modifier.size(20.dp)
            )
            if (!isLast) {
                Box(modifier = Modifier.width(2.dp).height(28.dp)
                    .clip(PaynexTokens.RadiusPill)
                    .background(if (done) c.confirmed.copy(alpha = 0.55f) else c.glassBorder))
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.padding(bottom = if (isLast) 0.dp else 16.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (done) FontWeight.SemiBold else FontWeight.Normal,
                color = if (done) c.textPrimary else c.textMuted)
            Text(detail, fontSize = 12.sp, color = c.textMuted)
        }
    }
}
