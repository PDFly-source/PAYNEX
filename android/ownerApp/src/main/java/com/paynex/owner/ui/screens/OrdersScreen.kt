package com.paynex.owner.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.delay

@Composable
fun OrdersScreen(
    state: OwnerUiState,
    onFilterChange: (String) -> Unit,
    onSelectOrder: (OrderUi?) -> Unit,
    onConfirmOrder: (orderId: String, attested: Boolean, utr: String) -> Unit,
    onRejectOrder: (orderId: String, reason: String) -> Unit
) {
    val c = LocalPaynexColors.current
    val selected = state.selectedOrder

    if (selected != null) {
        OrderDetailView(
            order = selected,
            loading = state.loading,
            onBack = { onSelectOrder(null) },
            onConfirm = { attested, utr -> onConfirmOrder(selected.id, attested, utr) },
            onReject = { reason -> onRejectOrder(selected.id, reason) }
        )
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        StaggerIn(0) {
            Column {
                Eyebrow("Tracked Orders", c.accentCyan)
                Spacer(Modifier.height(4.dp))
                Text(
                    "${state.orders.size} in this view • Bank verified: No",
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.textMuted
                )
            }
        }

        StaggerIn(1) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                listOf(
                    "all" to "All",
                    "pending" to "Pending",
                    "observed_paid" to "Observed",
                    "confirmed" to "Confirmed",
                    "rejected" to "Rejected"
                ).forEach { (key, label) ->
                    val isSelected = state.orderFilter == key
                    FilterChip(
                        selected = isSelected,
                        onClick = { onFilterChange(key) },
                        label = { Text(label, fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal) },
                        leadingIcon = if (isSelected) {
                            {
                                Icon(
                                    Icons.Rounded.Check,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        } else null,
                        colors = paynexChipColors(),
                        border = paynexChipBorder(isSelected)
                    )
                }
            }
        }

        if (state.orders.isEmpty()) {
            StaggerIn(2) {
                PaynexSolidCard {
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(c.glassFill)
                            .border(1.dp, c.glassBorder, CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(Icons.Rounded.Inbox, contentDescription = null, tint = c.accentCyan)
                    }
                    Spacer(Modifier.height(12.dp))
                    Text("No orders in this view", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                    Spacer(Modifier.height(4.dp))
                    Text("Create a tracked order from the Collect tab.", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
        } else {
            state.orders.forEachIndexed { idx, order ->
                StaggerIn(2 + idx.coerceAtMost(8)) {
                    PaynexSolidCard(
                        modifier = Modifier
                            .clip(PaynexTokens.RadiusCard)
                            .clickable { onSelectOrder(order) }
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(c.glassFill)
                                    .border(1.dp, c.glassBorder, CircleShape),
                                contentAlignment = Alignment.Center
                            ) {
                                Text("₹", color = c.accentCyan, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(order.reference, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                                Spacer(Modifier.height(2.dp))
                                Text(
                                    order.note.ifBlank { order.customerName.ifBlank { "Personal UPI" } },
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = c.textSecondary,
                                    maxLines = 1
                                )
                                Text(OwnerCore.formatIst(order.createdAt), fontSize = 11.sp, color = c.textMuted)
                                if (order.expiresAt.isNotBlank() &&
                                    (order.status == "pending" || order.status == "observed_paid")
                                ) {
                                    Text("Expires: ${OwnerCore.formatIst(order.expiresAt)}", fontSize = 11.sp, color = c.pending)
                                }
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text(
                                    OwnerCore.formatMinor(order.payableAmountMinor),
                                    style = MaterialTheme.typography.titleLarge,
                                    color = c.textPrimary
                                )
                                Spacer(Modifier.height(4.dp))
                                StatusPill(order.status)
                            }
                            Icon(
                                Icons.Rounded.ChevronRight,
                                contentDescription = null,
                                tint = c.textMuted,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderDetailView(
    order: OrderUi,
    loading: Boolean,
    onBack: () -> Unit,
    onConfirm: (Boolean, String) -> Unit,
    onReject: (String) -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var attested by remember { mutableStateOf(false) }
    var utrInput by remember { mutableStateOf("") }
    var rejectReason by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(
                shape = CircleShape,
                color = c.glassFill,
                border = BorderStroke(1.dp, c.glassBorder)
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back", tint = c.textPrimary)
                }
            }
            Spacer(Modifier.width(12.dp))
            Text("Order Detail", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
        }

        StaggerIn(0) {
            PaynexHeroCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(order.reference, style = MaterialTheme.typography.titleMedium, color = c.textSecondary)
                    StatusPill(order.status)
                }
                Spacer(Modifier.height(8.dp))
                CountUpAmount(
                    minor = order.payableAmountMinor,
                    style = MaterialTheme.typography.displaySmall,
                    color = c.textPrimary
                )
                if (order.note.isNotBlank()) {
                    Text("Note: ${order.note}", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
                }
                if (order.customerName.isNotBlank()) {
                    Text("Customer: ${order.customerName}", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
                }
                if (order.utrMasked.isNotBlank()) {
                    Text(
                        "Claimed UTR: ${order.utrMasked} (claim only, not proof)",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.accentCyan
                    )
                }
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        shape = PaynexTokens.RadiusPill,
                        color = c.pending.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, c.pending.copy(alpha = 0.4f))
                    ) {
                        Text(
                            "Bank verified: No",
                            fontSize = 12.sp,
                            color = c.pending,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    TextButton(
                        onClick = { copyText(context, "Order Reference", order.reference) },
                        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                    ) {
                        Icon(
                            Icons.Rounded.ContentCopy,
                            contentDescription = null,
                            tint = c.accentCyan,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Copy reference", color = c.accentCyan)
                    }
                }
            }
        }

        // Status Timeline
        StaggerIn(1) {
            PaynexSolidCard {
                Eyebrow("Status Timeline", c.textMuted)
                Spacer(Modifier.height(10.dp))
                TimelineStep("Order created (Pending)", OwnerCore.formatIst(order.createdAt).ifBlank { "Created" }, true, isLast = false)
                TimelineStep(
                    "Observed paid",
                    OwnerCore.formatIst(order.observedAt).ifBlank { "Awaiting observation or owner check" },
                    order.observedAt.isNotBlank() || order.status == "confirmed",
                    isLast = false
                )
                TimelineStep(
                    if (order.status == "rejected") "Rejected by owner" else "Confirmed by owner",
                    when (order.status) {
                        "confirmed" -> OwnerCore.formatIst(order.confirmedAt).ifBlank { "Confirmed" }
                        "rejected" -> order.rejectionReason.ifBlank { "Rejected" }
                        else -> "Requires owner attestation"
                    },
                    order.status == "confirmed" || order.status == "rejected",
                    isLast = true
                )
            }
        }

        AnimatedVisibility(
            visible = order.status == "pending" || order.status == "observed_paid",
            enter = fadeIn(tween(320)) + slideInVertically(tween(320)) { it / 6 },
            exit = fadeOut(tween(180))
        ) {
            PaynexSolidCard {
                Eyebrow("Owner Attestation", c.accentCyan)
                Spacer(Modifier.height(8.dp))
                if (order.status == "observed_paid") {
                    Surface(
                        shape = PaynexTokens.RadiusButton,
                        color = c.observed.copy(alpha = 0.12f),
                        border = BorderStroke(1.dp, c.observed.copy(alpha = 0.4f)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            "Observed paid is not confirmation. Confirm only after checking your bank/UPI app.",
                            fontSize = 12.sp,
                            color = c.observed,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                }
                OutlinedTextField(
                    value = utrInput,
                    onValueChange = { utrInput = it },
                    label = { Text("UTR / Reference (optional)") },
                    singleLine = true,
                    shape = PaynexTokens.RadiusButton,
                    colors = paynexFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(PaynexTokens.RadiusButton)
                        .background(if (attested) c.confirmed.copy(alpha = 0.12f) else c.glassFill)
                        .border(
                            1.dp,
                            if (attested) c.confirmed.copy(alpha = 0.5f) else c.glassBorder,
                            PaynexTokens.RadiusButton
                        )
                        .clickable { attested = !attested }
                        .padding(horizontal = 8.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Checkbox(
                        checked = attested,
                        onCheckedChange = { attested = it },
                        colors = CheckboxDefaults.colors(
                            checkedColor = c.confirmed,
                            checkmarkColor = c.bg,
                            uncheckedColor = c.textMuted
                        )
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "I checked my bank/UPI app and confirm I received this exact amount (Confirmed by owner, Bank verified: No).",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textPrimary
                    )
                }
                Spacer(Modifier.height(12.dp))
                PaynexPrimaryButton(
                    text = "Confirm by owner",
                    onClick = { onConfirm(attested, utrInput) },
                    enabled = attested,
                    loading = loading
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = rejectReason,
                    onValueChange = { rejectReason = it },
                    label = { Text("Rejection reason (if rejecting)") },
                    singleLine = true,
                    shape = PaynexTokens.RadiusButton,
                    colors = paynexFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = { onReject(rejectReason) },
                    enabled = !loading,
                    shape = PaynexTokens.RadiusButton,
                    border = BorderStroke(1.dp, c.error.copy(alpha = 0.55f)),
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = c.error),
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) {
                    Text("Reject Order", color = c.error, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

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
                Box(
                    modifier = Modifier
                        .width(2.dp)
                        .height(28.dp)
                        .clip(PaynexTokens.RadiusPill)
                        .background(if (done) c.confirmed.copy(alpha = 0.55f) else c.glassBorder)
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.padding(bottom = if (isLast) 0.dp else 16.dp)) {
            Text(
                title,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (done) FontWeight.SemiBold else FontWeight.Normal,
                color = if (done) c.textPrimary else c.textMuted
            )
            Text(detail, fontSize = 12.sp, color = c.textMuted)
        }
    }
}

@Composable
private fun Eyebrow(text: String, color: Color) {
    Text(
        text = text.uppercase(),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        letterSpacing = 1.2.sp,
        color = color
    )
}

@Composable
private fun CountUpAmount(minor: Long, style: TextStyle, color: Color) {
    val anim = remember { Animatable(0f) }
    LaunchedEffect(minor) {
        anim.animateTo(minor.toFloat(), tween(750, easing = FastOutSlowInEasing))
    }
    Text(
        text = OwnerCore.formatMinor(anim.value.toLong()),
        style = style,
        color = color,
        maxLines = 1
    )
}

@Composable
private fun paynexChipColors() = run {
    val c = LocalPaynexColors.current
    FilterChipDefaults.filterChipColors(
        containerColor = c.glassFill,
        labelColor = c.textSecondary,
        selectedContainerColor = c.accentCyan.copy(alpha = 0.24f),
        selectedLabelColor = c.textPrimary,
        selectedLeadingIconColor = c.accentCyan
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
