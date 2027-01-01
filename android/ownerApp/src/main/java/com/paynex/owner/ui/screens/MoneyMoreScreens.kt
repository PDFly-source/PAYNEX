package com.paynex.owner.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.VpnKey
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.delay

@Composable
fun LedgerScreen(state: OwnerUiState) {
    val c = LocalPaynexColors.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        StaggerIn(0) {
            PaynexHeroCard {
                Eyebrow("Internal Ledger Net", c.confirmed)
                Spacer(Modifier.height(6.dp))
                CountUpAmount(
                    minor = state.ledgerNetMinor,
                    style = MaterialTheme.typography.displaySmall,
                    color = c.confirmed
                )
                Spacer(Modifier.height(10.dp))
                Surface(
                    shape = PaynexTokens.RadiusPill,
                    color = c.pending.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, c.pending.copy(alpha = 0.4f))
                ) {
                    Text(
                        "Internal ledger - not your bank balance • Bank verified: No",
                        color = c.pending,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                    )
                }
            }
        }

        StaggerIn(1) {
            PaynexSolidCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.ReceiptLong, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Ledger Entries (${state.ledgerEntries.size})", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                }
                Spacer(Modifier.height(12.dp))
                if (state.ledgerEntries.isEmpty()) {
                    Text(
                        "No confirmed entries yet. Entries appear only after you confirm an order.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textMuted
                    )
                } else {
                    state.ledgerEntries.forEachIndexed { idx, entry ->
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(c.confirmed.copy(alpha = 0.12f))
                                    .border(1.dp, c.confirmed.copy(alpha = 0.35f), CircleShape),
                                contentAlignment = Alignment.Center
                            ) {
                                Text("₹", color = c.confirmed, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(entry.note.ifBlank { entry.orderId }, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                                Text("Confirmed by owner (${entry.attestedBy})", fontSize = 12.sp, color = c.textSecondary)
                                Text(OwnerCore.formatIst(entry.createdAt), fontSize = 11.sp, color = c.textMuted)
                            }
                            Text(
                                "+" + OwnerCore.formatMinor(entry.amountMinor),
                                style = MaterialTheme.typography.titleMedium,
                                color = c.confirmed
                            )
                        }
                        if (idx < state.ledgerEntries.lastIndex) HorizontalDivider(color = c.glassBorder)
                    }
                }
            }
        }
    }
}

@Composable
fun MoreScreen(
    state: OwnerUiState,
    onToggleTheme: () -> Unit,
    onDisableLink: (String) -> Unit,
    onOpenGateway: () -> Unit,
    onSignOut: () -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        StaggerIn(0) {
            PaynexHeroCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(52.dp)
                            .clip(CircleShape)
                            .background(c.accentCyan.copy(alpha = 0.16f))
                            .border(1.dp, c.accentCyan.copy(alpha = 0.45f), CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            state.profile.payeeName.trim().firstOrNull()?.uppercase() ?: "P",
                            color = c.accentCyan,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 20.sp
                        )
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Eyebrow("Owner Profile", c.accentCyan)
                        Spacer(Modifier.height(2.dp))
                        Text(
                            state.profile.payeeName.ifBlank { "Owner" },
                            style = MaterialTheme.typography.titleLarge,
                            color = c.textPrimary,
                            maxLines = 1
                        )
                        Text(state.ownerEmail, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary, maxLines = 1)
                    }
                }
                Spacer(Modifier.height(16.dp))
                HorizontalDivider(color = c.glassBorder)
                Spacer(Modifier.height(12.dp))
                ProfileRow("UPI ID", state.profile.upiId)
                ProfileRow("Payee Name", state.profile.payeeName)
                ProfileRow("Auth", state.authMethod)
                ProfileRow("Server", state.baseUrl)
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        shape = PaynexTokens.RadiusPill,
                        color = c.pending.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, c.pending.copy(alpha = 0.4f))
                    ) {
                        Text(
                            "Bank verified: No • Personal UPI direct",
                            fontSize = 11.sp,
                            color = c.pending,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    TextButton(
                        onClick = { copyText(context, "UPI ID", state.profile.upiId) },
                        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                    ) {
                        Icon(
                            Icons.Rounded.ContentCopy,
                            contentDescription = null,
                            tint = c.accentCyan,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Copy UPI", color = c.accentCyan)
                    }
                }
            }
        }

        StaggerIn(1) {
            PaynexSolidCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Rounded.DarkMode, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text("Dark Theme", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Text("Owner Logo dark-first palette", fontSize = 12.sp, color = c.textMuted)
                        }
                    }
                    Switch(
                        checked = state.darkTheme,
                        onCheckedChange = { onToggleTheme() },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = c.bg,
                            checkedTrackColor = c.accentCyan,
                            uncheckedThumbColor = c.textMuted,
                            uncheckedTrackColor = c.glassFill,
                            uncheckedBorderColor = c.glassBorder
                        )
                    )
                }
            }
        }


        StaggerIn(2) {
            PaynexSolidCard(
                modifier = Modifier
                    .clip(PaynexTokens.RadiusCard)
                    .clickable { onOpenGateway() }
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .clip(CircleShape)
                            .background(c.accentCyan.copy(alpha = 0.14f))
                            .border(1.dp, c.accentCyan.copy(alpha = 0.45f), CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            Icons.Rounded.VpnKey,
                            contentDescription = null,
                            tint = c.accentCyan,
                            modifier = Modifier.size(24.dp)
                        )
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                "Gateway",
                                style = MaterialTheme.typography.titleMedium,
                                color = c.textPrimary
                            )
                            Spacer(Modifier.width(8.dp))
                            Surface(
                                shape = PaynexTokens.RadiusPill,
                                color = c.accentCyan.copy(alpha = 0.14f),
                                border = BorderStroke(1.dp, c.accentCyan.copy(alpha = 0.4f))
                            ) {
                                Text(
                                    "Developer",
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = c.accentCyan,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                                )
                            }
                        }
                        Spacer(Modifier.height(2.dp))
                        Text(
                            "Apps, API keys & webhooks for your website or app",
                            fontSize = 12.sp,
                            color = c.textMuted
                        )
                    }
                    Icon(
                        Icons.Rounded.ChevronRight,
                        contentDescription = "Open Gateway",
                        tint = c.textMuted,
                        modifier = Modifier.size(22.dp)
                    )
                }
            }
        }

        StaggerIn(3) {
            PaynexSolidCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Link, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Payment Links (${state.paymentLinks.size})", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                }
                Spacer(Modifier.height(10.dp))
                if (state.paymentLinks.isEmpty()) {
                    Text("No payment links created yet.", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                } else {
                    state.paymentLinks.forEachIndexed { idx, link ->
                        Column(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        "${OwnerCore.formatMinor(link.amountMinor)} • ${link.label.ifBlank { "Payment" }}",
                                        style = MaterialTheme.typography.titleMedium,
                                        color = c.textPrimary
                                    )
                                    Text("Uses ${link.uses}/${link.maxUses}", fontSize = 12.sp, color = c.textMuted)
                                }
                                Surface(
                                    shape = PaynexTokens.RadiusPill,
                                    color = (if (link.enabled) c.confirmed else c.textMuted).copy(alpha = 0.14f),
                                    border = BorderStroke(
                                        1.dp,
                                        (if (link.enabled) c.confirmed else c.textMuted).copy(alpha = 0.4f)
                                    )
                                ) {
                                    Text(
                                        if (link.enabled) "Active" else "Disabled",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (link.enabled) c.confirmed else c.textMuted,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                                    )
                                }
                                if (link.enabled) {
                                    TextButton(
                                        onClick = { onDisableLink(link.id) },
                                        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                                    ) {
                                        Text("Disable", color = c.error)
                                    }
                                }
                            }
                            if (link.maxUses > 0) {
                                Spacer(Modifier.height(8.dp))
                                LinearProgressIndicator(
                                    progress = { (link.uses.toFloat() / link.maxUses.toFloat()).coerceIn(0f, 1f) },
                                    color = if (link.enabled) c.accentCyan else c.textMuted,
                                    trackColor = c.glassFill,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(6.dp)
                                        .clip(PaynexTokens.RadiusPill)
                                )
                            }
                        }
                        if (idx < state.paymentLinks.lastIndex) HorizontalDivider(color = c.glassBorder)
                    }
                }
            }
        }

        StaggerIn(4) {
            Button(
                onClick = onSignOut,
                colors = ButtonDefaults.buttonColors(containerColor = c.error.copy(alpha = 0.16f), contentColor = c.error),
                border = BorderStroke(1.dp, c.error.copy(alpha = 0.4f)),
                shape = PaynexTokens.RadiusButton,
                modifier = Modifier.fillMaxWidth().height(52.dp)
            ) {
                Text("Sign Out & Revoke Session", fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun ProfileRow(label: String, value: String) {
    val c = LocalPaynexColors.current
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        Spacer(Modifier.width(16.dp))
        Text(
            value,
            style = MaterialTheme.typography.bodyMedium,
            color = c.textPrimary,
            maxLines = 1,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1f, fill = false)
        )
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
