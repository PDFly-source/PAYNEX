package com.paynex.owner.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateColorAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.QrCodeCard
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import java.util.UUID
import kotlinx.coroutines.delay

@Composable
fun CollectScreen(
    state: OwnerUiState,
    onCreateOrder: (amount: String, note: String, expiryMinutes: Int, idempotencyKey: String) -> Unit,
    onCreateLink: (amount: String, note: String, expiryMinutes: Int, idempotencyKey: String) -> Unit,
    onClearActive: () -> Unit
) {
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

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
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
                        StatusPill(activeOrder.status)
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
                            "Expires: ${activeOrder.expiresAt}",
                            fontSize = 12.sp,
                            color = c.textMuted
                        )
                    }
                    Spacer(Modifier.height(16.dp))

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

                    when (activeOrder.status) {
                        "observed_paid" -> HonestBanner(
                            "Observed paid — not confirmed yet. Check your bank/UPI app, then confirm from Orders. Bank verified: No.",
                            c.observed
                        )
                        "confirmed" -> HonestBanner(
                            "Confirmed by owner. Bank verified: No.",
                            c.confirmed
                        )
                        else -> HonestBanner(
                            "Bank verified: No • Exact amount, zero paise offset. Order stays pending until confirmed by owner.",
                            c.pending
                        )
                    }
                    Spacer(Modifier.height(16.dp))

                    PaynexPrimaryButton(
                        text = "Open UPI App",
                        onClick = {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(activeOrder.upiIntent))
                            runCatching { context.startActivity(intent) }
                        }
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedButton(
                            onClick = { copyText(context, "UPI ID", state.profile.upiId) },
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.glassBorder),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                            modifier = Modifier.weight(1f).height(48.dp)
                        ) { Text("Copy UPI") }
                        OutlinedButton(
                            onClick = { copyText(context, "UPI Intent", activeOrder.upiIntent) },
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.glassBorder),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                            modifier = Modifier.weight(1f).height(48.dp)
                        ) { Text("Copy Intent") }
                        OutlinedButton(
                            onClick = { shareText(context, activeOrder.upiIntent) },
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.glassBorder),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.textPrimary),
                            modifier = Modifier.weight(1f).height(48.dp)
                        ) { Text("Share") }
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
private fun paynexChipColors(): FilterChipColors {
    val c = LocalPaynexColors.current
    return FilterChipDefaults.filterChipColors(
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
