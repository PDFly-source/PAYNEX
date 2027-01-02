package com.paynex.owner.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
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
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.Backup
import androidx.compose.material.icons.rounded.Block
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.Devices
import androidx.compose.material.icons.rounded.Inbox
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.NotificationsActive
import androidx.compose.material.icons.rounded.PhotoCamera
import androidx.compose.material.icons.rounded.Storefront
import androidx.compose.material.icons.rounded.Palette
import androidx.compose.material.icons.rounded.People
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Science
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material.icons.rounded.VpnKey
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.LedgerEntryUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.ShareExport
import com.paynex.owner.Stage15Core
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.delay

@Composable
fun LedgerScreen(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var range by remember { mutableStateOf("30") } // today | 7 | 30 | all
    var tagFilter by remember { mutableStateOf("all") }
    var entryKind by remember { mutableStateOf("expense") }
    var entryAmount by remember { mutableStateOf("") }
    var entryNote by remember { mutableStateOf("") }
    var entryTags by remember { mutableStateOf("") }
    var tagEditEntry by remember { mutableStateOf<LedgerEntryUi?>(null) }
    var tagEditText by remember { mutableStateOf("") }

    val allEntries = remember(state.ledgerEntries, state.settings.localLedgerJson) {
        val local = vm.localLedgerEntries().filter { localEntry ->
            state.ledgerEntries.none { it.id == localEntry.id }
        }
        (local + state.ledgerEntries).sortedByDescending { it.createdAt }
    }
    val ranged = allEntries.filter { entry ->
        when (range) {
            "today" -> Stage15Core.isTodayIst(entry.createdAt)
            "7" -> Stage15Core.isWithinDays(entry.createdAt, 7)
            "30" -> Stage15Core.isWithinDays(entry.createdAt, 30)
            else -> true
        }
    }
    val allTags = ranged.flatMap { it.tags }.distinct().sorted()
    val filtered = if (tagFilter == "all") ranged else ranged.filter { tagFilter in it.tags }
    val credits = filtered.filter { it.direction != "debit" }.sumOf { it.amountMinor }
    val debits = filtered.filter { it.direction == "debit" }.sumOf { it.amountMinor }
    val peakEntry = filtered.maxByOrNull { it.amountMinor }
    val peakDay = state.dashboard.chartPoints.maxByOrNull { it.totalMinor }
    val appBreakdown = filtered
        .filter { it.direction != "debit" }
        .groupBy { it.appSource.ifBlank { it.attestedBy.ifBlank { "Owner confirmed" } } }
        .mapValues { (_, entries) -> entries.sumOf { it.amountMinor } }
        .entries.sortedByDescending { it.value }
    val dailyCap = if (state.settings.dailyCapMinor > 0) state.settings.dailyCapMinor else state.profile.dailyCapMinor
    val capFraction = Stage15Core.percentOf(state.dashboard.confirmedTodayMinor, dailyCap)

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)
    ) {
        StaggerIn(0) {
            PaynexHeroCard {
                Eyebrow15("Internal Ledger Net", c.confirmed)
                Spacer(Modifier.height(6.dp))
                CountUpAmount(state.ledgerNetMinor, MaterialTheme.typography.displaySmall, c.confirmed)
                Spacer(Modifier.height(10.dp))
                Badge15("Internal ledger — not your bank balance • Bank verified: No", c.pending)
                Spacer(Modifier.height(14.dp))
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column {
                        Text("In (filtered)", fontSize = 12.sp, color = c.textMuted)
                        Text("+" + OwnerCore.formatMinor(credits), color = c.confirmed,
                            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("Out (refund/expense)", fontSize = 12.sp, color = c.textMuted)
                        Text("-" + OwnerCore.formatMinor(debits), color = c.error,
                            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        StaggerIn(1) {
            PaynexSolidCard {
                Eyebrow15("Date range", c.accentCyan)
                Spacer(Modifier.height(10.dp))
                ChipRow15(
                    listOf("today" to "Today", "7" to "7 days", "30" to "30 days", "all" to "All time"),
                    range
                ) { range = it }
                if (allTags.isNotEmpty()) {
                    Spacer(Modifier.height(12.dp))
                    Eyebrow15("Tags", c.textMuted)
                    Spacer(Modifier.height(8.dp))
                    ChipRow15(listOf("all" to "All tags") + allTags.map { it to it }, tagFilter) { tagFilter = it }
                }
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    GhostSmallButton("Export CSV", {
                        val csv = buildString {
                            appendLine("id,order_id,kind,direction,amount_inr,note,tags,app,bank_matched,auto_confirmed,created_at_ist")
                            filtered.forEach { e ->
                                appendLine(listOf(
                                    e.id, e.orderId, e.kind, e.direction,
                                    "%.2f".format(e.amountMinor / 100.0), e.note,
                                    e.tags.joinToString(";"), e.appSource,
                                    e.bankMatched.toString(), e.autoConfirmed.toString(),
                                    OwnerCore.formatIst(e.createdAt)
                                ).joinToString(",") { Stage15Core.csvEscape(it) })
                            }
                        }
                        if (!ShareExport.shareCsv(context, "paynex-ledger.csv", csv))
                            vm.showInfo("Could not create CSV")
                    }, Modifier.weight(1f))
                    GhostSmallButton("Export PDF", {
                        val lines = filtered.map { e ->
                            "${OwnerCore.formatIst(e.createdAt)}  ${if (e.direction == "debit") "-" else "+"}${OwnerCore.formatMinor(e.amountMinor)}  ${e.kind}  ${e.note}" +
                                if (e.bankMatched) "  [bank matched]" else ""
                        }.ifEmpty { listOf("No entries in this range") }
                        if (!ShareExport.sharePdfLines(context, "paynex-ledger.pdf",
                                "PAYNEX ONE Ledger (Bank verified: No)", lines))
                            vm.showInfo("Could not create PDF")
                    }, Modifier.weight(1f))
                }
            }
        }

        StaggerIn(2) {
            PaynexSolidCard {
                Eyebrow15("Insights", c.accentCyan)
                Spacer(Modifier.height(10.dp))
                if (peakEntry != null) {
                    Text("Peak entry: ${OwnerCore.formatMinor(peakEntry.amountMinor)} • ${peakEntry.note.ifBlank { peakEntry.kind }}",
                        style = MaterialTheme.typography.bodyMedium, color = c.textPrimary)
                }
                if (peakDay != null && peakDay.totalMinor > 0) {
                    Spacer(Modifier.height(4.dp))
                    Text("Peak day (7d): ${peakDay.day} • ${OwnerCore.formatMinor(peakDay.totalMinor)}",
                        style = MaterialTheme.typography.bodyMedium, color = c.textPrimary)
                }
                if (dailyCap > 0) {
                    Spacer(Modifier.height(12.dp))
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Limit guard (today vs cap)", fontSize = 12.sp, color = c.textMuted)
                        Text("${(capFraction * 100).toInt()}%", fontSize = 12.sp,
                            color = if (capFraction >= 0.9f) c.error else c.textPrimary,
                            fontWeight = FontWeight.Bold)
                    }
                    Spacer(Modifier.height(6.dp))
                    LinearProgressIndicator(
                        progress = { capFraction },
                        color = when {
                            capFraction >= 0.9f -> c.error
                            capFraction >= 0.7f -> c.pending
                            else -> c.accentCyan
                        },
                        trackColor = c.glassFill,
                        modifier = Modifier.fillMaxWidth().height(8.dp).clip(PaynexTokens.RadiusPill)
                    )
                    if (capFraction >= 0.9f) {
                        Spacer(Modifier.height(8.dp))
                        InfoBanner15("Near daily cap — server may refuse new orders. Raise the cap in Customize if needed.", c.error)
                    }
                }
                if (appBreakdown.isNotEmpty()) {
                    Spacer(Modifier.height(14.dp))
                    Eyebrow15("By app / source", c.textMuted)
                    Spacer(Modifier.height(8.dp))
                    val maxApp = appBreakdown.maxOf { it.value }.coerceAtLeast(1L)
                    appBreakdown.forEach { (app, total) ->
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(app, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
                            Text(OwnerCore.formatMinor(total), style = MaterialTheme.typography.bodyMedium,
                                color = c.textPrimary, fontWeight = FontWeight.SemiBold)
                        }
                        Spacer(Modifier.height(4.dp))
                        LinearProgressIndicator(
                            progress = { Stage15Core.percentOf(total, maxApp) },
                            color = c.accentCyan, trackColor = c.glassFill,
                            modifier = Modifier.fillMaxWidth().height(6.dp).clip(PaynexTokens.RadiusPill)
                        )
                        Spacer(Modifier.height(10.dp))
                    }
                }
            }
        }

        StaggerIn(3) {
            PaynexSolidCard {
                Eyebrow15("Add refund / expense", c.pending)
                Spacer(Modifier.height(10.dp))
                ChipRow15(listOf("expense" to "Expense", "refund" to "Refund"), entryKind) { entryKind = it }
                Spacer(Modifier.height(10.dp))
                Field15(entryAmount, { entryAmount = it }, "Amount (INR)", keyboardType = KeyboardType.Decimal)
                Spacer(Modifier.height(10.dp))
                Field15(entryNote, { entryNote = it }, "Note")
                Spacer(Modifier.height(10.dp))
                Field15(entryTags, { entryTags = it }, "Tags (comma separated)")
                Spacer(Modifier.height(12.dp))
                PrimarySmallButton("Add entry", {
                    vm.addManualLedgerEntry(entryKind, entryAmount, entryNote, entryTags)
                    entryAmount = ""; entryNote = ""; entryTags = ""
                }, Modifier.fillMaxWidth())
            }
        }

        StaggerIn(4) {
            PaynexSolidCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.ReceiptLong, contentDescription = null, tint = c.accentCyan,
                        modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Ledger Entries (${filtered.size})", style = MaterialTheme.typography.titleMedium,
                        color = c.textPrimary)
                }
                Spacer(Modifier.height(12.dp))
                if (filtered.isEmpty()) {
                    Text("No entries in this range. Entries appear after auto-confirm or manual confirm.",
                        style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                } else {
                    filtered.forEachIndexed { idx, entry ->
                        Column(modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(
                                    modifier = Modifier.size(36.dp).clip(PaynexTokens.RadiusChip) // HTML .r
                                        .background((if (entry.direction == "debit") c.error else c.confirmed).copy(alpha = 0.14f)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Text("₹", color = if (entry.direction == "debit") c.error else c.confirmed,
                                        fontWeight = FontWeight.Bold, fontSize = 16.sp)
                                }
                                Spacer(Modifier.width(12.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(entry.note.ifBlank { entry.orderId.ifBlank { entry.kind } },
                                        style = MaterialTheme.typography.titleMedium, color = c.textPrimary, maxLines = 1)
                                    Text(
                                        when {
                                            entry.attestedBy.contains("screenshot_utr") ->
                                                "Auto-confirmed • Screenshot/UTR matched"
                                            entry.autoConfirmed -> "Auto-confirmed • Notification matched"
                                            entry.kind != "collection" -> entry.kind.replaceFirstChar { it.uppercase() } + " by owner"
                                            else -> "Confirmed by owner (${entry.attestedBy.ifBlank { "owner" }})"
                                        } + if (entry.appSource.isNotBlank()) " • ${entry.appSource}" else "",
                                        fontSize = 12.sp, color = c.textSecondary
                                    )
                                    val whenText = OwnerCore.formatIst(entry.createdAt)
                                    if (whenText.isNotBlank()) Text(whenText, fontSize = 11.sp, color = c.textMuted)
                                    if (entry.tags.isNotEmpty()) {
                                        Spacer(Modifier.height(4.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            entry.tags.take(4).forEach { tag -> Badge15(tag, c.accentCyan) }
                                        }
                                    }
                                }
                                Text(
                                    (if (entry.direction == "debit") "-" else "+") + OwnerCore.formatMinor(entry.amountMinor),
                                    style = MaterialTheme.typography.titleMedium,
                                    color = if (entry.direction == "debit") c.error else c.confirmed
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically) {
                                val tickTint = if (entry.bankMatched) c.confirmed else c.textMuted
                                Box(
                                    modifier = Modifier.clip(PaynexTokens.RadiusPill)
                                        .background(tickTint.copy(alpha = 0.12f))
                                        .border(1.dp, tickTint.copy(alpha = 0.45f), PaynexTokens.RadiusPill)
                                        .clickable { vm.toggleBankMatched(entry.id, !entry.bankMatched) }
                                        .padding(horizontal = 10.dp, vertical = 6.dp)
                                ) {
                                    Text(
                                        if (entry.bankMatched) "✓ Bank matched" else "○ Bank match?",
                                        fontSize = 11.sp, fontWeight = FontWeight.Bold, color = tickTint
                                    )
                                }
                                if (entry.autoConfirmed) Badge15("Auto-ticked", c.confirmed)
                                Spacer(Modifier.weight(1f))
                                TextButton(onClick = {
                                    tagEditEntry = entry
                                    tagEditText = entry.tags.joinToString(", ")
                                }) { Text("Tags", color = c.accentCyan) }
                            }
                        }
                        if (idx < filtered.lastIndex) HorizontalDivider(color = c.glassBorder)
                    }
                }
            }
        }
        Spacer(Modifier.height(16.dp))
    }

    if (tagEditEntry != null) {
        AlertDialog(
            onDismissRequest = { tagEditEntry = null },
            title = { Text("Entry tags") },
            text = {
                Field15(tagEditText, { tagEditText = it }, "Tags (comma separated)")
            },
            confirmButton = {
                TextButton(onClick = {
                    vm.setEntryTags(tagEditEntry!!.id, tagEditText)
                    tagEditEntry = null
                }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { tagEditEntry = null }) { Text("Cancel") } }
        )
    }
}

@Composable
fun MoreScreen(
    state: OwnerUiState,
    vm: OwnerViewModel,
    onOpenGateway: () -> Unit,
    onOpenSection: (MoreSection) -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val settings = state.settings

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)
    ) {
        StaggerIn(0) {
            PaynexHeroCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier.size(52.dp).clip(CircleShape)
                            .background(c.accentCyan.copy(alpha = 0.16f))
                            .border(1.dp, c.accentCyan.copy(alpha = 0.45f), CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(state.profile.payeeName.trim().firstOrNull()?.uppercase() ?: "P",
                            color = c.accentCyan, fontWeight = FontWeight.ExtraBold, fontSize = 20.sp)
                    }
                    Spacer(Modifier.width(14.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Eyebrow15("Owner Profile", c.accentCyan)
                        Spacer(Modifier.height(2.dp))
                        Text(state.profile.payeeName.ifBlank { "Owner" },
                            style = MaterialTheme.typography.titleLarge, color = c.textPrimary, maxLines = 1)
                        Text(state.ownerEmail, style = MaterialTheme.typography.bodyMedium,
                            color = c.textSecondary, maxLines = 1)
                    }
                    if (settings.sandboxMode) Badge15("TEST", c.pending)
                }
                Spacer(Modifier.height(16.dp))
                HorizontalDivider(color = c.glassBorder)
                Spacer(Modifier.height(12.dp))
                ProfileRow("UPI ID", state.profile.upiId)
                ProfileRow("Payee Name", state.profile.payeeName)
                ProfileRow("Auth", state.authMethod.ifBlank { "—" })
                ProfileRow("Server", state.baseUrl)
                Spacer(Modifier.height(10.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Badge15("Bank verified: No • Personal UPI direct", c.pending)
                    Spacer(Modifier.weight(1f))
                    TextButton(
                        onClick = { ShareExport.copyText(context, "UPI ID", state.profile.upiId) },
                        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                    ) {
                        Icon(Icons.Rounded.ContentCopy, contentDescription = null, tint = c.accentCyan,
                            modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Copy UPI", color = c.accentCyan)
                    }
                }
            }
        }

        // Screenshot/UTR verify FIRST in More (owner report
        // 2027-01-02: row was buried below profile/theme/collect
        // cards and never seen).
        StaggerIn(1) {
            PaynexSolidCard {
                Eyebrow15("Notification first, then UTR, then screenshot", c.confirmed)
                Spacer(Modifier.height(6.dp))
                HubRow(Icons.Rounded.PhotoCamera, "UTR / Screenshot Verify",
                    "Upload screenshot (OCR) or paste 12-digit UTR — auto-matches",
                    badge = if (settings.autoConfirmScreenshotUtrEnabled) "AUTO ON" else "REVIEW") {
                    onOpenSection(MoreSection.VerifyUtr)
                }
            }
        }

        StaggerIn(1) {
            PaynexSolidCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.DarkMode, contentDescription = null, tint = c.accentCyan,
                        modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Dark Theme", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                        Text("Owner logo dark-first palette", fontSize = 12.sp, color = c.textMuted)
                    }
                    Switch(
                        checked = state.darkTheme,
                        onCheckedChange = { vm.toggleTheme() },
                        colors = SwitchDefaults.colors(
                            checkedThumbColor = c.bg, checkedTrackColor = c.accentCyan,
                            uncheckedThumbColor = c.textMuted, uncheckedTrackColor = c.glassFill,
                            uncheckedBorderColor = c.glassBorder
                        )
                    )
                }
            }
        }

        StaggerIn(2) {
            PaynexSolidCard {
                Eyebrow15("Collect & customers", c.accentCyan)
                Spacer(Modifier.height(6.dp))
                HubRow(Icons.Rounded.Link, "Payment Links",
                    "Create, upgrade, copy, share QR, delete",
                    badge = state.paymentLinks.count { it.enabled }.toString()) {
                    onOpenSection(MoreSection.Links)
                }
                HubRow(Icons.Rounded.AccountBalanceWallet, "Multi-UPI Switcher",
                    "Saved UPI profiles for POS & QR") { onOpenSection(MoreSection.MultiUpi) }
                HubRow(Icons.Rounded.Storefront, "Merchant Intent Mode",
                    "Merchant VPA no-block UPI intent",
                    badge = if (settings.merchantModeActive) "ON" else "") {
                    onOpenSection(MoreSection.MerchantIntent)
                }
                HubRow(Icons.Rounded.People, "Customers", "VIP / block",
                    badge = state.stage15.customers.size.toString()) { onOpenSection(MoreSection.Customers) }
                HubRow(Icons.Rounded.Inbox, "Unmatched Inbox", "Payments needing a match",
                    badge = state.stage15.unmatched.size.toString()) { onOpenSection(MoreSection.Unmatched) }
            }
        }

        StaggerIn(3) {
            PaynexSolidCard {
                Eyebrow15("Auto-confirm", c.confirmed)
                Spacer(Modifier.height(6.dp))
                HubRow(Icons.Rounded.NotificationsActive, "LocalProof",
                    "Notification-matched auto-confirm",
                    badge = if (settings.autoConfirmEnabled) "AUTO ON" else "MANUAL") {
                    onOpenSection(MoreSection.LocalProof)
                }
                HubRow(Icons.Rounded.Tune, "Parser Rules", "Custom notification parsing") {
                    onOpenSection(MoreSection.ParserRules)
                }
                HubRow(Icons.Rounded.CloudOff, "Offline Queue", "Queued evidence & diagnostics",
                    badge = state.stage15.queueCount.toString()) { onOpenSection(MoreSection.OfflineQueue) }
            }
        }

        StaggerIn(4) {
            PaynexSolidCard {
                Eyebrow15("Security & data", c.accentCyan)
                Spacer(Modifier.height(6.dp))
                HubRow(Icons.Rounded.Lock, "App Lock", "Biometric + PIN",
                    badge = if (settings.appLockEnabled) "ON" else "") { onOpenSection(MoreSection.AppLock) }
                HubRow(Icons.Rounded.Backup, "Backup & Restore", "Encrypted JSON export / import") {
                    onOpenSection(MoreSection.Backup)
                }
                HubRow(Icons.Rounded.Devices, "Devices", "Multi-device sessions") {
                    onOpenSection(MoreSection.Devices)
                }
                HubRow(Icons.Rounded.Science, "Sandbox / Test Mode", "Test orders without live money",
                    badge = if (settings.sandboxMode) "TEST" else "") { onOpenSection(MoreSection.Sandbox) }
            }
        }

        StaggerIn(5) {
            PaynexSolidCard {
                Eyebrow15("Developer & design", c.accentCyan)
                Spacer(Modifier.height(6.dp))
                HubRow(Icons.Rounded.VpnKey, "Gateway", "Apps, API keys & webhooks") { onOpenGateway() }
                HubRow(Icons.Rounded.Code, "Developer", "Health, HMAC, logs, playground, snippets") {
                    onOpenSection(MoreSection.Developer)
                }
                HubRow(Icons.Rounded.Palette, "Customize", "AMOLED, accent, glass, layout, branding") {
                    onOpenSection(MoreSection.Customize)
                }
            }
        }

        StaggerIn(6) {
            Button(
                onClick = { vm.signOut() },
                colors = ButtonDefaults.buttonColors(
                    containerColor = c.error.copy(alpha = 0.16f), contentColor = c.error),
                border = BorderStroke(1.dp, c.error.copy(alpha = 0.4f)),
                shape = PaynexTokens.RadiusButton,
                modifier = Modifier.fillMaxWidth().height(52.dp)
            ) { Text("Sign Out & Revoke Session", fontWeight = FontWeight.Bold) }
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun ProfileRow(label: String, value: String) {
    val c = LocalPaynexColors.current
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        Spacer(Modifier.width(16.dp))
        Text(value.ifBlank { "—" }, style = MaterialTheme.typography.bodyMedium, color = c.textPrimary,
            maxLines = 1, textAlign = TextAlign.End, modifier = Modifier.weight(1f, fill = false))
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
