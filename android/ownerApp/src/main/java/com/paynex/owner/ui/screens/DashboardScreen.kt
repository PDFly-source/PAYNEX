package com.paynex.owner.ui.screens

import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.LocalProof
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.ShareExport
import com.paynex.owner.Stage15Core
import com.paynex.owner.TimeseriesPoint
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.delay

@Composable
fun DashboardScreen(
    state: OwnerUiState,
    vm: OwnerViewModel,
    onOpenOrder: (OrderUi) -> Unit,
    onGoCollect: () -> Unit,
    onOpenSection: (MoreSection) -> Unit
) {
    val settings = state.settings
    val sections = settings.homeLayoutOrder.filter { it !in settings.homeHiddenSections }
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap) // HTML main gap:10
    ) {
        sections.forEachIndexed { index, section ->
            StaggerIn(index.coerceAtMost(6)) {
                when (section) {
                    "hero" -> HeroSection(state, vm)
                    "health" -> HealthSection(state, vm, onOpenSection)
                    "quick_actions" -> QuickActionsSection(state, vm, onGoCollect)
                    "cap_target" -> CapTargetSection(state)
                    "pending_observed" -> PendingObservedSection(state)
                    "graph" -> GraphSection(state)
                    "ticker" -> if (settings.tickerEnabled) TickerSection(state)
                    "recent" -> RecentSection(state, onOpenOrder)
                    else -> Unit
                }
            }
        }
        val computed = OwnerCore.formatIst(state.dashboard.computedAt)
        Text(
            text = if (computed.isNotBlank())
                "Data as of $computed IST • Internal ledger — not your bank balance • Bank verified: No"
            else "Internal ledger — not your bank balance • Bank verified: No",
            fontSize = 11.sp,
            color = LocalPaynexColors.current.textMuted
        )
        Spacer(Modifier.height(10.dp))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HeroSection(state: OwnerUiState, vm: OwnerViewModel) {
    // HTML home order: hero card, two cards, accepting-payments card.
    val c = LocalPaynexColors.current
    val d = state.dashboard
    val settings = state.settings
    val context = LocalContext.current
    val permissionGranted = LocalProof.isListenerEnabled(context)
    val listenerOn = settings.localProofEnabled && permissionGranted
    Column(verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)) {
        PaynexHeroCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("CONFIRMED TODAY", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = c.confirmed)
                    CountUpAmount(d.confirmedTodayMinor, MaterialTheme.typography.displaySmall, c.confirmed)
                    Text(
                        "${d.confirmedTodayCount} confirmed" +
                            if (d.autoConfirmedTodayCount > 0) " • ${d.autoConfirmedTodayCount} auto-confirmed" else "",
                        fontSize = 11.sp, color = c.textMuted
                    )
                }
                Surface(shape = CircleShape, color = c.glassFill, border = BorderStroke(1.dp, c.glassBorder),
                    modifier = Modifier.size(44.dp)) { // HTML .ib 44 circle
                    IconButton(onClick = { vm.refreshAllData() }) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = c.accentCyan)
                    }
                }
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(top = 8.dp)) { // HTML pills wrap
                Badge15(
                    when {
                        settings.collectionPaused -> "● Collection paused"
                        listenerOn -> "● Observer ON • Auto-confirm ${if (settings.autoConfirmEnabled) "ON" else "OFF"}"
                        settings.localProofEnabled -> "○ Permission NOT granted"
                        permissionGranted -> "○ Observer OFF (permission granted)"
                        else -> "○ Observer OFF"
                    },
                    when {
                        settings.collectionPaused -> c.pending
                        listenerOn -> c.confirmed
                        else -> c.textMuted
                    }
                )
                if (settings.sandboxMode) Badge15("TEST MODE", c.pending)
                val latestOffset = (state.orders + d.recentOrders)
                    .firstOrNull { it.status == "pending" && it.offsetPaise > 0 }?.offsetPaise
                Badge15(
                    if (latestOffset != null) "Paise +${latestOffset}p" else "Paise: ${settings.paiseMode.replace('_', ' ')}",
                    c.accentCyan
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)) {
            PaynexSolidCard(modifier = Modifier.weight(1f)) {
                Text("This Month", fontSize = 11.sp, color = c.textMuted)
                CountUpAmount(d.confirmedMonthMinor, MaterialTheme.typography.headlineSmall, c.textPrimary)
            }
            PaynexSolidCard(modifier = Modifier.weight(1f)) {
                Text("Bank verified", fontSize = 11.sp, color = c.textMuted)
                Text("No", fontSize = 19.sp, fontWeight = FontWeight.Bold, color = c.pending) // HTML .n.amb
                Text("Notification matched", fontSize = 11.sp, color = c.textMuted)
            }
        }
        PaynexSolidCard {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(if (settings.collectionPaused) "Collection paused" else "Accepting payments",
                        fontSize = 13.sp, color = c.textPrimary, fontWeight = FontWeight.Bold)
                    Text(if (settings.collectionPaused) "New orders paused by you" else "Pause collection",
                        fontSize = 11.sp, color = c.textMuted)
                }
                Switch( // HTML #sw: cyan on, #40566b paused, white knob
                    checked = settings.collectionPaused,
                    onCheckedChange = { vm.setCollectionPaused(it) },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = Color.White, checkedTrackColor = Color(0xFF40566B),
                        uncheckedThumbColor = Color.White, uncheckedTrackColor = c.accentCyan,
                        uncheckedBorderColor = Color.Transparent
                    )
                )
            }
        }
    }
}

@Composable
private fun HealthSection(state: OwnerUiState, vm: OwnerViewModel, onOpenSection: (MoreSection) -> Unit) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var tick by remember { mutableIntStateOf(0) }
    val listenerEnabled = remember(tick) { LocalProof.isListenerEnabled(context) }
    val batteryOptimised = remember(tick) {
        val pm = context.getSystemService(PowerManager::class.java)
        pm != null && !pm.isIgnoringBatteryOptimizations(context.packageName)
    }
    val issues = buildList {
        if (!listenerEnabled)
            add("Notification permission NOT granted — auto-confirm cannot hear Paytm/Slice credits" to "listener")
        if (!state.settings.localProofEnabled)
            add("LocalProof is off — payments need manual confirm" to "localproof")
        if (state.settings.localProofEnabled && state.settings.localProofApps.isEmpty())
            add("No UPI apps selected to observe — turn on Paytm / Slice" to "localproof")
        if (batteryOptimised)
            add("Battery optimisation may kill the listener" to "battery")
        if (state.stage15.queueCount > 0)
            add("${state.stage15.queueCount} evidence item(s) waiting to sync" to "queue")
        if (state.settings.collectionPaused)
            add("Collection is paused" to "paused")
    }
    if (issues.isEmpty()) {
        PaynexSolidCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(modifier = Modifier.size(10.dp).clip(CircleShape).background(c.confirmed))
                Spacer(Modifier.width(10.dp))
                Text("All healthy — observer listening, queue empty, collection live.",
                    style = MaterialTheme.typography.bodyMedium, color = c.textPrimary)
            }
        }
        return
    }
    PaynexSolidCard {
        Eyebrow15("Needs attention", c.pending)
        Spacer(Modifier.height(10.dp))
        issues.forEachIndexed { index, (message, kind) ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(message, style = MaterialTheme.typography.bodyMedium, color = c.textPrimary,
                    modifier = Modifier.weight(1f))
                Spacer(Modifier.width(10.dp))
                GhostSmallButton("Fix Now", {
                    when (kind) {
                        "listener" -> LocalProof.openListenerSettings(context)
                        "localproof" -> onOpenSection(MoreSection.LocalProof)
                        "battery" -> {
                            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                Uri.parse("package:" + context.packageName))
                            runCatching { context.startActivity(intent) }.onFailure {
                                runCatching {
                                    context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
                                }
                            }
                        }
                        "queue" -> vm.syncLocalProof()
                        "paused" -> vm.setCollectionPaused(false)
                    }
                    tick++
                })
            }
            if (index < issues.lastIndex) Divider15()
        }
        Spacer(Modifier.height(8.dp))
        TextButton(onClick = { tick++; vm.refreshLocalStage15Counts() }) {
            Text("Re-check health", color = c.accentCyan)
        }
    }
}

@Composable
private fun QuickActionsSection(state: OwnerUiState, vm: OwnerViewModel, onGoCollect: () -> Unit) {
    val context = LocalContext.current
    var showVerify by remember { mutableStateOf(false) }
    var utrInput by remember { mutableStateOf("") }
    // HTML .three: bare 58dp glass action tiles, Create primary gradient.
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionTile15("Create", Icons.Rounded.Add, primary = true, onClick = onGoCollect, modifier = Modifier.weight(1f))
            ActionTile15("UTR Lookup", Icons.Rounded.Check, primary = false, onClick = { showVerify = true }, modifier = Modifier.weight(1f))
            ActionTile15("Share", Icons.Rounded.Share, primary = false, onClick = {
                val active = state.settings.activeUpi(state.profile.upiId, state.profile.payeeName)
                val payload = if (OwnerCore.isValidUpiId(active.upiId)) {
                    val enc = { v: String -> java.net.URLEncoder.encode(v, "UTF-8").replace("+", "%20") }
                    // pa verbatim "@" (never %40), pn %20.
                    "upi://pay?pa=" + active.upiId.trim() + "&pn=" + enc(active.payeeName) + "&cu=INR"
                } else null
                val bmp = if (payload != null) ShareExport.qrCardBitmap(
                    payload, state.settings.qrCardTitle, null, active.payeeName, active.upiId,
                    state.settings.qrCardFooter, false
                ) else null
                if (bmp == null || !ShareExport.shareBitmap(context, bmp, "paynex-qr.png", "Share QR"))
                    vm.showInfo("Could not create QR image")
            }, modifier = Modifier.weight(1f))
        }
        Text("Share QR is your UPI card (payer enters amount). For an exact tracked amount, use Collect.",
            fontSize = 11.sp, color = LocalPaynexColors.current.textMuted)
    }
    if (showVerify) {
        AlertDialog(
            onDismissRequest = { showVerify = false },
            title = { Text("UTR Lookup") },
            text = {
                Column {
                    Text(
                        "Look up a UTR. To confirm a payment, use " +
                            "Notification didn't confirm? Paste UTR / Screenshot" on the " +
                            "Collect order, Order Detail, or More \u2192 UTR / Screenshot Verify (notification first).",
                        fontSize = 12.sp
                    )
                    Spacer(Modifier.height(10.dp))
                    Field15(utrInput, { utrInput = it }, "UTR / reference")
                    if (state.stage15.verifyUtrResult.isNotBlank()) {
                        Spacer(Modifier.height(10.dp))
                        Text(state.stage15.verifyUtrResult, fontSize = 13.sp)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { vm.verifyUtr(utrInput) }) { Text("Verify") }
            },
            dismissButton = { TextButton(onClick = { showVerify = false }) { Text("Close") } }
        )
    }
}

@Composable
private fun ActionTile15(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector,
    primary: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val c = LocalPaynexColors.current
    Box(
        modifier = modifier.height(58.dp) // HTML .a
            .clip(PaynexTokens.RadiusCard)
            .background(if (primary) PaynexTokens.BrandGradientHorizontal else c.glassBrush)
            .border(1.dp, if (primary) Color.White.copy(alpha = 0.35f) else c.glassBorder, PaynexTokens.RadiusCard)
            .clickable { onClick() },
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Icon(icon, contentDescription = label, tint = if (primary) PaynexTokens.OnAccent else c.textPrimary,
                modifier = Modifier.size(20.dp))
            Text(label, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                color = if (primary) PaynexTokens.OnAccent else c.textPrimary)
        }
    }
}

@Composable
private fun CapTargetSection(state: OwnerUiState) {
    val c = LocalPaynexColors.current
    val d = state.dashboard
    val dailyCap = if (state.settings.dailyCapMinor > 0) state.settings.dailyCapMinor else state.profile.dailyCapMinor
    val monthlyCap = if (state.settings.monthlyCapMinor > 0) state.settings.monthlyCapMinor else state.profile.monthlyCapMinor
    val target = state.settings.dailyTargetMinor
    PaynexSolidCard {
        Text("CAPS & TARGET", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = c.accentCyan)
        Spacer(Modifier.height(12.dp))
        if (dailyCap > 0) {
            MeterRow("Daily cap", d.confirmedTodayMinor, dailyCap)
            Spacer(Modifier.height(12.dp))
        }
        if (monthlyCap > 0) {
            MeterRow("Monthly cap", d.confirmedMonthMinor, monthlyCap)
            Spacer(Modifier.height(12.dp))
        }
        if (dailyCap <= 0 && monthlyCap <= 0) {
            Text("Server caps not loaded yet.", fontSize = 13.sp, color = c.textMuted)
            Spacer(Modifier.height(8.dp))
        }
        if (target > 0) {
            MeterRow("Today's target", d.confirmedTodayMinor, target, targetMode = true)
        } else {
            Text("Set a daily target in More → Customize to track progress here.",
                fontSize = 12.sp, color = c.textMuted)
        }
        val nearCap = dailyCap > 0 && Stage15Core.percentOf(d.confirmedTodayMinor, dailyCap) >= 0.9f
        if (nearCap) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15("Limit guard: you are at ${(Stage15Core.percentOf(d.confirmedTodayMinor, dailyCap) * 100).toInt()}% of today's cap. New orders may be refused by the server.", c.error)
        }
    }
}

@Composable
private fun MeterRow(label: String, valueMinor: Long, limitMinor: Long, targetMode: Boolean = false) {
    val c = LocalPaynexColors.current
    val fraction = Stage15Core.percentOf(valueMinor, limitMinor)
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
        Text("${OwnerCore.formatMinor(valueMinor)} / ${OwnerCore.formatMinor(limitMinor)} • ${(fraction * 100).toInt()}%",
            style = MaterialTheme.typography.bodyMedium, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
    }
    Spacer(Modifier.height(6.dp))
    LinearProgressIndicator(
        progress = { fraction },
        color = when {
            targetMode && fraction >= 1f -> c.confirmed
            fraction >= 0.9f -> c.error
            fraction >= 0.7f -> c.pending
            else -> c.accentCyan
        },
        trackColor = c.glassFill,
        modifier = Modifier.fillMaxWidth().height(5.dp).clip(PaynexTokens.RadiusPill) // HTML .t
    )
    if (targetMode && fraction >= 1f) {
        Spacer(Modifier.height(6.dp))
        Text("Target reached 🎉", fontSize = 12.sp, color = c.confirmed, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun PendingObservedSection(state: OwnerUiState) {
    val c = LocalPaynexColors.current
    val d = state.dashboard
    val reviewOrders = state.orders.filter { it.needsReview }
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)) {
        PaynexSolidCard(modifier = Modifier.weight(1f)) {
            StatusDotLabel("Pending", c.pending, pulse = false)
            Spacer(Modifier.height(6.dp))
            CountUpAmount(d.pendingMinor, MaterialTheme.typography.headlineSmall, c.textPrimary) // HTML .n
            Text("${d.pendingCount} open", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        }
        PaynexSolidCard(modifier = Modifier.weight(1f)) {
            StatusDotLabel("Observed Review", c.observed, pulse = reviewOrders.isNotEmpty() || d.observedReviewCount > 0)
            Spacer(Modifier.height(6.dp))
            CountUpAmount(d.observedReviewMinor, MaterialTheme.typography.headlineSmall, c.textPrimary)
            Text(
                if (reviewOrders.isNotEmpty()) "${reviewOrders.size} mismatch/duplicate to check"
                else "${d.observedReviewCount} observed",
                style = MaterialTheme.typography.bodyMedium, color = c.textMuted
            )
        }
    }
}

@Composable
private fun GraphSection(state: OwnerUiState) {
    val c = LocalPaynexColors.current
    val points = state.dashboard.chartPoints
    var selected by remember(points) { mutableIntStateOf(points.lastIndex.coerceAtLeast(0)) }
    val orders = state.orders + state.dashboard.recentOrders
    val confirmed = orders.count { it.status == "confirmed" }
    val rejected = if (state.dashboard.rejectedCount > 0) state.dashboard.rejectedCount
        else orders.count { it.status == "rejected" }
    val expired = if (state.dashboard.expiredCount > 0) state.dashboard.expiredCount
        else orders.count { it.status == "expired" }
    val success = Stage15Core.successRatePercent(confirmed, rejected, expired)
    PaynexSolidCard {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically) {
            Text("7-Day Confirmed Volume", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Badge15(if (success != null) "Success $success%" else "Success —", c.confirmed)
        }
        Spacer(Modifier.height(4.dp))
        Text("Tap a bar for that day • Auto-confirmed + owner-confirmed",
            fontSize = 12.sp, color = c.textMuted)
        Spacer(Modifier.height(12.dp))
        CollectionBarChart(points = points, selectedIndex = selected, onSelect = { selected = it })
        val point = points.getOrNull(selected)
        if (point != null) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15(
                "${point.day}: ${OwnerCore.formatMinor(point.totalMinor)} across ${point.count} confirmed order(s)",
                c.accentCyan
            )
        }
    }
}

@Composable
private fun TickerSection(state: OwnerUiState) {
    val c = LocalPaynexColors.current
    val items = (state.orders + state.dashboard.recentOrders)
        .distinctBy { it.id }
        .take(8)
        .map { order ->
            "${order.statusLabel}: ${OwnerCore.formatMinor(order.payableAmountMinor)}" +
                if (order.reference.isNotBlank()) " • ${order.reference}" else ""
        }
    if (items.isEmpty()) return
    var index by remember(items) { mutableIntStateOf(0) }
    LaunchedEffect(items) {
        while (true) {
            delay(3500)
            index = (index + 1) % items.size
        }
    }
    PaynexSolidCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(c.accentCyan))
            Spacer(Modifier.width(10.dp))
            Text(items[index], style = MaterialTheme.typography.bodyMedium, color = c.textPrimary,
                modifier = Modifier.weight(1f), maxLines = 1)
            Text("${index + 1}/${items.size}", fontSize = 11.sp, color = c.textMuted)
        }
    }
}

@Composable
private fun RecentSection(state: OwnerUiState, onOpenOrder: (OrderUi) -> Unit) {
    // HTML: Recent Orders + .seg All/Confirmed/Expired + .o rows.
    val c = LocalPaynexColors.current
    val d = state.dashboard
    var filter by remember { mutableStateOf("all") }
    val shown = d.recentOrders.filter {
        when (filter) {
            "confirmed" -> it.status == "confirmed"
            "expired" -> it.status == "expired"
            else -> true
        }
    }
    PaynexSolidCard {
        Text("Recent Orders", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = c.textPrimary)
        Row( // HTML .seg: black 25% pill, pad 3, buttons 36, on white 20%
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 4.dp)
                .clip(PaynexTokens.RadiusPill).background(Color.Black.copy(alpha = 0.25f)).padding(3.dp)
        ) {
            listOf("all" to "All", "confirmed" to "Confirmed", "expired" to "Expired").forEach { (key, label) ->
                Box(
                    modifier = Modifier.weight(1f).height(36.dp).clip(PaynexTokens.RadiusPill)
                        .background(if (filter == key) Color.White.copy(alpha = 0.20f) else Color.Transparent)
                        .clickable { filter = key },
                    contentAlignment = Alignment.Center
                ) {
                    Text(label, fontSize = 11.sp, fontWeight = FontWeight.SemiBold,
                        color = if (filter == key) c.textPrimary else c.textMuted)
                }
            }
        }
        if (shown.isEmpty()) {
            Text(if (d.recentOrders.isEmpty()) "No orders yet. Tap Collect to create your first tracked order."
                 else "No ${filter} orders in recent list.",
                fontSize = 11.sp, color = c.textMuted)
        } else {
            shown.forEachIndexed { idx, order ->
                Row(
                    modifier = Modifier.fillMaxWidth().clickable { onOpenOrder(order) }
                        .padding(vertical = 10.dp), // HTML .o
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box( // HTML .r 36 r12 cyan14%
                        modifier = Modifier.size(36.dp).clip(PaynexTokens.RadiusChip)
                            .background(c.accentCyan.copy(alpha = 0.14f)),
                        contentAlignment = Alignment.Center
                    ) { Text("₹", color = c.accentCyan, fontSize = 15.sp) }
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(order.reference.ifBlank { order.id }, fontSize = 12.sp, fontWeight = FontWeight.Bold,
                            color = c.textPrimary, maxLines = 1)
                        val createdIst = OwnerCore.formatIst(order.createdAt)
                        Text(
                            (order.note.ifBlank { order.customerName.ifBlank { "Payment" } }) +
                                if (createdIst.isNotBlank()) " • $createdIst IST" else "",
                            fontSize = 11.sp, color = c.textMuted, maxLines = 1)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(OwnerCore.formatMinor(order.payableAmountMinor),
                            fontSize = 13.sp, fontWeight = FontWeight.Bold, color = c.textPrimary)
                        Text("● " + OwnerCore.statusPillLabel(order.status, order.autoConfirmed),
                            fontSize = 10.sp,
                            color = when (order.status) {
                                "confirmed" -> c.confirmed
                                "pending" -> c.pending
                                "observed_paid" -> c.observed
                                else -> c.textMuted
                            })
                    }
                }
                if (idx < shown.lastIndex) HorizontalDivider(color = Color.White.copy(alpha = 0.10f))
            }
        }
    }
}

@Composable
private fun StatusDotLabel(label: String, color: Color, pulse: Boolean) {
    val alpha = if (pulse) {
        val transition = rememberInfiniteTransition(label = "observedPulse")
        val value by transition.animateFloat(
            initialValue = 0.35f, targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(700), RepeatMode.Reverse),
            label = "observedDotAlpha"
        )
        value
    } else 1f
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(color.copy(alpha = alpha)))
        Spacer(Modifier.width(8.dp))
        Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = color)
    }
}

@Composable
private fun CountUpAmount(minor: Long, style: TextStyle, color: Color) {
    val anim = remember { Animatable(0f) }
    LaunchedEffect(minor) { anim.animateTo(minor.toFloat(), tween(750, easing = FastOutSlowInEasing)) }
    Text(text = OwnerCore.formatMinor(anim.value.toLong()), style = style, color = color, maxLines = 1)
}

@Composable
private fun StaggerIn(index: Int, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val progress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        delay(index * 45L)
        progress.animateTo(1f, tween(320, easing = FastOutSlowInEasing))
    }
    Box(modifier = modifier.graphicsLayer {
        alpha = progress.value
        translationY = (1f - progress.value) * 18.dp.toPx()
    }) { content() }
}

@Composable
private fun CollectionBarChart(points: List<TimeseriesPoint>, selectedIndex: Int, onSelect: (Int) -> Unit) {
    val c = LocalPaynexColors.current
    val maxVal = (points.maxOfOrNull { it.totalMinor } ?: 100L).coerceAtLeast(100L)
    if (points.isEmpty()) {
        Box(modifier = Modifier.fillMaxWidth().height(96.dp), contentAlignment = Alignment.Center) {
            Text("No confirmed collections in the last 7 days",
                style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        }
        return
    }
    val progress = remember { Animatable(0f) }
    LaunchedEffect(points) {
        progress.snapTo(0f)
        progress.animateTo(1f, tween(700, easing = FastOutSlowInEasing))
    }
    val trackColor = c.glassFill
    Box(modifier = Modifier.fillMaxWidth().height(110.dp)) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val count = points.size.coerceAtLeast(1)
            val slotW = size.width / count
            val barW = (slotW * 0.52f).coerceAtMost(36.dp.toPx())
            points.forEachIndexed { index, pt ->
                val x = index * slotW + (slotW - barW) / 2f
                drawRoundRect(
                    color = if (index == selectedIndex) c.accentCyan.copy(alpha = 0.22f) else trackColor,
                    topLeft = Offset(x, 0f),
                    size = Size(barW, size.height),
                    cornerRadius = CornerRadius(8.dp.toPx(), 8.dp.toPx())
                )
                if (pt.totalMinor > 0L) {
                    val ratio = (pt.totalMinor.toFloat() / maxVal.toFloat()).coerceIn(0.08f, 1f)
                    val barH = size.height * ratio * progress.value
                    if (barH > 0f) {
                        drawRoundRect(
                            brush = PaynexTokens.BrandGradient,
                            topLeft = Offset(x, size.height - barH),
                            size = Size(barW, barH),
                            cornerRadius = CornerRadius(8.dp.toPx(), 8.dp.toPx())
                        )
                    }
                }
            }
        }
        Row(modifier = Modifier.fillMaxSize()) {
            points.forEachIndexed { index, _ ->
                Box(modifier = Modifier.weight(1f).fillMaxSize().clickable { onSelect(index) })
            }
        }
    }
    Spacer(Modifier.height(8.dp))
    Row(modifier = Modifier.fillMaxWidth()) {
        points.forEachIndexed { index, pt ->
            Text(
                text = pt.day.takeLast(5),
                fontSize = 10.sp,
                fontWeight = if (index == selectedIndex) FontWeight.Bold else FontWeight.Normal,
                color = if (index == selectedIndex) c.accentCyan else c.textMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f).clickable { onSelect(index) }
            )
        }
    }
}
