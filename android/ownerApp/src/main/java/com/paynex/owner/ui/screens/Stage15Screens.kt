package com.paynex.owner.ui.screens

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.KNOWN_UPI_APPS
import com.paynex.owner.LocalProof
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.ParserRule
import com.paynex.owner.PosPreset
import com.paynex.owner.ShareExport
import com.paynex.owner.Stage15Core
import com.paynex.owner.UpiProfileLocal
import com.paynex.owner.VoiceTts
import com.paynex.owner.appLabelForPackage
import com.paynex.owner.ui.components.QrCodeCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import java.util.UUID

enum class MoreSection(val title: String, val subtitle: String) {
    Links("Payment Links", "Create, upgrade, copy, share QR, delete"),
    MultiUpi("Multi-UPI Switcher", "Saved UPI profiles for POS & QR"),
    LocalProof("LocalProof", "Notification-matched auto-confirm"),
    ParserRules("Parser Rules", "Custom notification parsing"),
    OfflineQueue("Offline Queue", "Queued evidence & diagnostics"),
    Devices("Devices", "Multi-device sessions"),
    Sandbox("Sandbox / Test Mode", "Test orders without live money"),
    AppLock("App Lock", "Biometric + PIN"),
    Backup("Backup & Restore", "Encrypted JSON export / import"),
    Developer("Developer", "Gateway, health, HMAC, playground"),
    Customize("Customize", "AMOLED, accent, glass, layout, branding"),
    Customers("Customers", "VIP / block"),
    Unmatched("Unmatched Inbox", "Payments needing a match"),
    VerifyUtr("UTR / Screenshot Verify", "Notification first, then UTR, then screenshot OCR"),
    MerchantIntent("Merchant Intent Mode", "Merchant VPA no-block UPI intent")
}

@Composable
fun MoreSectionScreen(
    section: MoreSection,
    state: OwnerUiState,
    vm: OwnerViewModel,
    onBack: () -> Unit,
    onOpenGateway: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaynexTokens.ScreenPadding),
        verticalArrangement = Arrangement.spacedBy(PaynexTokens.ScreenGap)
    ) {
        SubScreenHeader(section.title, section.subtitle, onBack)
        when (section) {
            MoreSection.Links -> LinksSection(state, vm)
            MoreSection.MultiUpi -> MultiUpiSection(state, vm)
            MoreSection.LocalProof -> LocalProofSection(state, vm)
            MoreSection.ParserRules -> ParserRulesSection(state, vm)
            MoreSection.OfflineQueue -> OfflineQueueSection(state, vm)
            MoreSection.Devices -> DevicesSection(state, vm)
            MoreSection.Sandbox -> SandboxSection(state, vm)
            MoreSection.AppLock -> AppLockSection(state, vm)
            MoreSection.Backup -> BackupSection(state, vm)
            MoreSection.Developer -> DeveloperSection(state, vm, onOpenGateway)
            MoreSection.Customize -> CustomizeSection(state, vm)
            MoreSection.Customers -> CustomersSection(state, vm)
            MoreSection.Unmatched -> UnmatchedSection(state, vm)
            MoreSection.VerifyUtr -> VerifyUtrSection(state, vm)
            MoreSection.MerchantIntent -> MerchantIntentSection(state, vm)
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun LinksSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var amount by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    var expiry by remember { mutableStateOf("1440") }
    var qrLinkId by remember { mutableStateOf<String?>(null) }
    var upgradeLinkId by remember { mutableStateOf<String?>(null) }
    var upgradeUses by remember { mutableStateOf("") }

    SectionCard("New payment link", "Shareable checkout link for an exact amount") {
        Field15(amount, { amount = it }, "Amount (INR)", keyboardType = KeyboardType.Decimal)
        Spacer(Modifier.height(10.dp))
        Field15(label, { label = it }, "Label (optional)")
        Spacer(Modifier.height(10.dp))
        ChipRow15(
            listOf("60" to "1 hour", "1440" to "1 day", "10080" to "7 days", "43200" to "30 days"),
            expiry
        ) { expiry = it }
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Create Link", onClick = {
            vm.createShareableLink(amount, label.ifBlank { "Payment" }, expiry.toIntOrNull() ?: 1440,
                UUID.randomUUID().toString())
        }, modifier = Modifier.fillMaxWidth(), enabled = !state.loading)
        if (!state.activeCollectLinkUrl.isNullOrBlank()) {
            Spacer(Modifier.height(10.dp))
            Text(state.activeCollectLinkUrl, fontSize = 12.sp, color = c.accentCyan)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostSmallButton("Copy", { ShareExport.copyText(context, "PAYNEX Link", state.activeCollectLinkUrl) },
                    Modifier.weight(1f))
                GhostSmallButton("Share", { ShareExport.shareText(context, state.activeCollectLinkUrl) },
                    Modifier.weight(1f))
            }
        }
    }

    val visibleLinks = state.paymentLinks.filter { it.id !in state.settings.hiddenLinkIds }
    SectionCard("Your links (${visibleLinks.size})") {
        if (visibleLinks.isEmpty()) {
            Empty15("No payment links yet. Create one above.")
        } else {
            visibleLinks.forEachIndexed { index, link ->
                Column(modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("${OwnerCore.formatMinor(link.amountMinor)} • ${link.label.ifBlank { "Payment" }}",
                                style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Text("Uses ${link.uses}/${link.maxUses}" +
                                if (link.expiresAt.isNotBlank()) " • Expires ${OwnerCore.formatIst(link.expiresAt)}" else "",
                                fontSize = 12.sp, color = c.textMuted)
                        }
                        Badge15(if (link.enabled) "Active" else "Disabled",
                            if (link.enabled) c.confirmed else c.textMuted)
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GhostSmallButton("Copy", {
                            if (link.url.isNotBlank()) ShareExport.copyText(context, "PAYNEX Link", link.url)
                            else vm.showInfo("Link URL not returned by server yet")
                        }, Modifier.weight(1f))
                        GhostSmallButton("Share", {
                            if (link.url.isNotBlank()) ShareExport.shareText(context, link.url)
                            else vm.showInfo("Link URL not returned by server yet")
                        }, Modifier.weight(1f))
                        GhostSmallButton("QR", { qrLinkId = link.id }, Modifier.weight(1f))
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GhostSmallButton("Upgrade", { upgradeLinkId = link.id; upgradeUses = link.maxUses.toString() },
                            Modifier.weight(1f))
                        if (link.enabled) {
                            GhostSmallButton("Disable", { vm.disableLink(link.id) }, Modifier.weight(1f))
                        }
                        GhostSmallButton("Delete", { vm.deleteLink(link.id) }, Modifier.weight(1f), tint = c.error)
                    }
                    if (qrLinkId == link.id && link.url.isNotBlank()) {
                        Spacer(Modifier.height(12.dp))
                        Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                            QrCodeCard(payload = link.url)
                        }
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            GhostSmallButton("Share QR image", {
                                val bmp = ShareExport.qrCardBitmap(link.url, state.settings.qrCardTitle,
                                    link.amountMinor, state.profile.payeeName, state.profile.upiId,
                                    state.settings.qrCardFooter, state.settings.qrShowAmount)
                                if (bmp == null || !ShareExport.shareBitmap(context, bmp, "paynex-link-qr.png", "Share QR"))
                                    vm.showInfo("Could not create QR image")
                            }, Modifier.weight(1f))
                            GhostSmallButton("Save QR", {
                                val bmp = ShareExport.qrCardBitmap(link.url, state.settings.qrCardTitle,
                                    link.amountMinor, state.profile.payeeName, state.profile.upiId,
                                    state.settings.qrCardFooter, state.settings.qrShowAmount)
                                vm.showInfo(if (bmp != null && ShareExport.saveBitmapToGallery(context, bmp, "paynex-link-qr.png"))
                                    "QR saved to Pictures/PAYNEX" else "Could not save QR")
                            }, Modifier.weight(1f))
                        }
                    }
                }
                if (index < visibleLinks.lastIndex) Divider15()
            }
        }
    }

    if (upgradeLinkId != null) {
        AlertDialog(
            onDismissRequest = { upgradeLinkId = null },
            title = { Text("Upgrade link") },
            text = {
                Column {
                    Text("Extend expiry and/or raise max uses.", fontSize = 13.sp)
                    Spacer(Modifier.height(10.dp))
                    Field15(upgradeUses, { upgradeUses = it }, "Max uses", keyboardType = KeyboardType.Number)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    vm.upgradeLink(upgradeLinkId!!, 1440, upgradeUses.toIntOrNull())
                    upgradeLinkId = null
                }) { Text("Extend +1 day & save") }
            },
            dismissButton = { TextButton(onClick = { upgradeLinkId = null }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun MultiUpiSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    var label by remember { mutableStateOf("") }
    var upi by remember { mutableStateOf("") }
    var payee by remember { mutableStateOf("") }
    val active = state.settings.activeUpi(state.profile.upiId, state.profile.payeeName)

    InfoBanner15(
        "Active for POS / dynamic QR / share: ${active.payeeName} (${active.upiId}). " +
            "Tracked orders always use the server profile until you make a profile primary.",
        c.accentCyan
    )
    SectionCard("Saved UPI profiles") {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Server profile", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                Text("${state.profile.payeeName} • ${state.profile.upiId}", fontSize = 12.sp, color = c.textMuted)
            }
            if (state.settings.activeUpiProfileId.isBlank()) Badge15("Active", c.confirmed)
            else GhostSmallButton("Use", { vm.updateSettings { it.copy(activeUpiProfileId = "") } })
        }
        state.settings.upiProfiles.forEach { profile ->
            Divider15()
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(profile.label.ifBlank { profile.payeeName },
                        style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                    Text("${profile.payeeName} • ${profile.upiId}", fontSize = 12.sp, color = c.textMuted)
                }
                if (state.settings.activeUpiProfileId == profile.id) Badge15("Active", c.confirmed)
                else GhostSmallButton("Use", { vm.updateSettings { it.copy(activeUpiProfileId = profile.id) } })
            }
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GhostSmallButton("Make server primary", { vm.makeUpiPrimary(profile) }, Modifier.weight(1f))
                GhostSmallButton("Delete", {
                    vm.updateSettings {
                        it.copy(
                            upiProfiles = it.upiProfiles.filter { p -> p.id != profile.id },
                            activeUpiProfileId = if (it.activeUpiProfileId == profile.id) "" else it.activeUpiProfileId
                        )
                    }
                }, Modifier.weight(1f), tint = c.error)
            }
        }
        Spacer(Modifier.height(8.dp))
        Text("Making a profile primary changes the server UPI identity; the server may ask you to re-confirm collection.",
            fontSize = 12.sp, color = c.pending)
    }
    SectionCard("Add UPI profile") {
        Field15(label, { label = it }, "Label (e.g. Shop)")
        Spacer(Modifier.height(10.dp))
        Field15(upi, { upi = it }, "UPI ID (name@bank)")
        Spacer(Modifier.height(10.dp))
        Field15(payee, { payee = it }, "Payee name")
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save Profile", onClick = {
            if (!OwnerCore.isValidUpiId(upi)) vm.reportError("Enter a valid UPI ID (e.g. kr69@ptyes)")
            else if (payee.isBlank()) vm.reportError("Payee name is required")
            else {
                val profile = UpiProfileLocal(UUID.randomUUID().toString(), label.trim(), upi.trim(), payee.trim())
                vm.updateSettings { it.copy(upiProfiles = it.upiProfiles + profile, activeUpiProfileId = profile.id) }
                label = ""; upi = ""; payee = ""
                vm.showInfo("UPI profile saved & active for POS/QR")
            }
        }, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun LocalProofSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val settings = state.settings
    var permissionTick by remember { mutableStateOf(0) }
    val listenerEnabled = remember(permissionTick) { LocalProof.isListenerEnabled(context) }
    var customPackage by remember { mutableStateOf("") }
    var simulatorApp by remember { mutableStateOf(KNOWN_UPI_APPS.first().first) }
    var simulatorText by remember {
        mutableStateOf("You received ₹250.00 from Rahul. UTR 412345678901")
    }

    LaunchedEffect(Unit) { permissionTick++; vm.refreshLocalStage15Counts() }

    SectionCard("How LocalProof works", "Owner consent only • bank_verified stays No") {
        Text(
            "PAYNEX reads ONLY UPI credit notifications from apps you toggle ON below, " +
                "extracts amount + UTR, and sends that evidence to your server. OTP notifications " +
                "are rejected before any scan and never stored. Matched payments auto-confirm; " +
                "mismatch / duplicate / ambiguous payments wait in Observed Review.",
            fontSize = 13.sp, color = c.textSecondary
        )
        Spacer(Modifier.height(12.dp))
        ToggleRow("LocalProof", "Observe toggled UPI apps on this phone", settings.localProofEnabled,
            { vm.updateSettings { s -> s.copy(localProofEnabled = it) } })
        Divider15()
        ToggleRow("Auto-confirm matched payments", "ON by default — no manual confirm on the happy path",
            settings.autoConfirmEnabled, { vm.setAutoConfirm(it) })
        Spacer(Modifier.height(8.dp))
        InfoBanner15(
            "Risk note: auto-confirm trusts the notification + amount/UTR match. A spoofed or " +
                "misread notification could confirm a payment you did not receive. Keep only your " +
                "real UPI apps toggled ON, and turn auto-confirm OFF if you prefer manual review.",
            c.pending
        )
        Divider15()
        ToggleRow("Voice announcement", "Speak on auto-confirm / review", settings.ttsEnabled,
            { vm.updateSettings { s -> s.copy(ttsEnabled = it) } })
        Divider15()
        ToggleRow("Auto receipt image", "Save receipt to Pictures/PAYNEX on auto-confirm",
            settings.autoReceiptEnabled, { vm.updateSettings { s -> s.copy(autoReceiptEnabled = it) } })
        Divider15()
        ToggleRow("Telegram notify", "Server sends a Telegram message on auto-confirm",
            settings.telegramNotifyEnabled, { vm.updateSettings { s -> s.copy(telegramNotifyEnabled = it) } })
        if (settings.telegramNotifyEnabled) {
            Spacer(Modifier.height(10.dp))
            var chatId by remember(settings.telegramChatId) { mutableStateOf(settings.telegramChatId) }
            Field15(chatId, { chatId = it }, "Telegram chat ID")
            Spacer(Modifier.height(8.dp))
            GhostSmallButton("Save chat ID", {
                vm.updateSettings { it.copy(telegramChatId = chatId.trim()) }
                vm.showInfo("Telegram chat ID saved")
            }, Modifier.fillMaxWidth())
        }
    }

    SectionCard("Notification access permission") {
        val observing = settings.localProofApps
            .joinToString(", ") { appLabelForPackage(it) }
            .ifBlank { "no apps selected" }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(modifier = Modifier.size(10.dp).clip(CircleShape)
                .background(
                    if (listenerEnabled && settings.localProofEnabled) c.confirmed else c.error
                ))
            Spacer(Modifier.width(10.dp))
            Text(
                when {
                    !listenerEnabled ->
                        "Permission: NOT GRANTED — auto-confirm cannot hear " +
                            "Paytm/Slice credit notifications. Tap Open Android " +
                            "Settings and allow PAYNEX LocalProof."
                    !settings.localProofEnabled ->
                        "Permission: GRANTED, but LocalProof is OFF above — " +
                            "credit notifications are ignored."
                    settings.localProofApps.isEmpty() ->
                        "Permission: GRANTED, LocalProof ON, but no UPI apps " +
                            "are toggled on below — nothing is observed."
                    else ->
                        "Permission: GRANTED • LocalProof ON • Observing: " +
                            "$observing. Matched credits auto-confirm."
                },
                style = MaterialTheme.typography.bodyMedium, color = c.textPrimary,
                modifier = Modifier.weight(1f)
            )
        }
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PrimarySmallButton("Open Android Settings", {
                LocalProof.openListenerSettings(context)
            }, Modifier.weight(1f))
            GhostSmallButton("Re-check", { permissionTick++; vm.refreshLocalStage15Counts() }, Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        GhostSmallButton("Fix battery optimisation (keep listener alive)", {
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                Uri.parse("package:" + context.packageName))
            runCatching { context.startActivity(intent) }
                .onFailure {
                    runCatching { context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
                }
        }, Modifier.fillMaxWidth())
    }

    SectionCard("UPI apps to observe", "Only toggled apps are ever read") {
        KNOWN_UPI_APPS.forEachIndexed { index, (pkg, label) ->
            ToggleRow(label, pkg, pkg in settings.localProofApps, { on ->
                vm.updateSettings {
                    it.copy(localProofApps = if (on) it.localProofApps + pkg else it.localProofApps - pkg)
                }
            })
            if (index < KNOWN_UPI_APPS.lastIndex) Divider15()
        }
        val customApps = settings.localProofApps.filter { pkg -> KNOWN_UPI_APPS.none { it.first == pkg } }
        customApps.forEach { pkg ->
            Divider15()
            ToggleRow(appLabelForPackage(pkg), pkg, true, {
                vm.updateSettings { s -> s.copy(localProofApps = s.localProofApps - pkg) }
            })
        }
        Spacer(Modifier.height(12.dp))
        Field15(customPackage, { customPackage = it }, "Custom app package (e.g. com.bank.app)")
        Spacer(Modifier.height(8.dp))
        GhostSmallButton("Add custom app", {
            val pkg = customPackage.trim()
            if (pkg.contains('.') && pkg.length > 3) {
                vm.updateSettings { it.copy(localProofApps = it.localProofApps + pkg) }
                customPackage = ""
            } else vm.reportError("Enter a valid package name")
        }, Modifier.fillMaxWidth())
    }

    SectionCard("Test simulator", "Test-mode only — evidence is marked test") {
        ChipRow15(KNOWN_UPI_APPS.take(4).map { it.first to it.second }, simulatorApp) { simulatorApp = it }
        Spacer(Modifier.height(10.dp))
        Field15(simulatorText, { simulatorText = it }, "Sample notification text", singleLine = false)
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostSmallButton("Parse only", { vm.runSimulator(simulatorApp, simulatorText, false) }, Modifier.weight(1f))
            PrimarySmallButton("Queue TEST evidence", { vm.runSimulator(simulatorApp, simulatorText, true) }, Modifier.weight(1f))
        }
        if (state.stage15.simulatorResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15(state.stage15.simulatorResult, c.accentCyan)
        }
        Spacer(Modifier.height(8.dp))
        Text("Try an OTP text — it must be rejected with no amount extracted.",
            fontSize = 12.sp, color = c.textMuted)
    }

    SectionCard("Sync & server status", "Queued evidence: ${state.stage15.queueCount}") {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PrimarySmallButton("Sync now", { vm.syncLocalProof() }, Modifier.weight(1f))
            GhostSmallButton("Server status", { vm.loadLocalProofServerStatus() }, Modifier.weight(1f))
        }
        if (state.stage15.localProofServerStatus.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            Text(state.stage15.localProofServerStatus, fontSize = 12.sp, color = c.textSecondary)
        }
    }

    SectionCard(
        "Auto-confirm chain (last credit)",
        "Seen \u2192 parsed \u2192 queued \u2192 sent \u2192 server outcome"
    ) {
        val connected = remember(permissionTick) { LocalProof.isListenerConnected(context) }
        Text(
            "Listener: " + when {
                !listenerEnabled -> "permission NOT granted"
                connected -> "connected"
                else -> "permission granted but NOT connected \u2014 reopen the app / re-toggle access in Android Settings"
            },
            fontSize = 12.sp,
            color = if (listenerEnabled && connected) c.confirmed else c.error
        )
        Spacer(Modifier.height(8.dp))
        listOf(
            "seen" to "Last notification seen",
            "parsed" to "Last parsed",
            "queued" to "Last queued",
            "sent" to "Last sent",
            "outcome" to "Server outcome"
        ).forEach { (stage, label) ->
            val value = remember(permissionTick, state.stage15.diagnostics) {
                LocalProof.stage(context, stage)
            }
            Text(
                "$label: " + value.ifBlank { "never" },
                fontSize = 12.sp, color = c.textSecondary
            )
            Spacer(Modifier.height(4.dp))
        }
        Text(
            "Self-healing: a background worker every 15 minutes rebinds " +
                "the listener, flushes queued evidence and auto-links " +
                "unmatched credits — even with the app closed or phone locked. " +
                "Opening the app does the same immediately.",
            fontSize = 12.sp, color = c.textMuted
        )
        Spacer(Modifier.height(8.dp))
        GhostSmallButton("Rebind listener + sync now", {
            LocalProof.requestRebind(context)
            vm.syncLocalProof()
            permissionTick++
        }, Modifier.fillMaxWidth())
    }

    SectionCard(
        "Listener diagnostics",
        "Why a notification was queued, auto-confirmed, or ignored"
    ) {
        val lines = state.stage15.diagnostics
            .filter { it.contains("LocalProof") }
            .takeLast(12).reversed()
        if (lines.isEmpty()) {
            Empty15("No LocalProof events yet. Ignored notifications will show their reason here.")
        } else {
            lines.forEach { line ->
                Text(line, fontSize = 11.sp, color = c.textSecondary)
                Spacer(Modifier.height(6.dp))
            }
        }
        GhostSmallButton("Refresh diagnostics", {
            permissionTick++; vm.refreshLocalStage15Counts()
        }, Modifier.fillMaxWidth())
    }
}

@Composable
private fun ParserRulesSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    var name by remember { mutableStateOf("") }
    var pkg by remember { mutableStateOf("") }
    var amountRegex by remember { mutableStateOf("received\\s+₹\\s*([0-9,]+(?:\\.[0-9]{1,2})?)") }
    var utrRegex by remember { mutableStateOf("UTR\\s*[:#]?\\s*([A-Za-z0-9]{8,22})") }
    var testText by remember { mutableStateOf("You received ₹499.50 UTR: 412345678901") }
    var testResult by remember { mutableStateOf("") }

    InfoBanner15(
        "Rules run before the built-in parser. Capture group 1 must be the amount (and UTR). " +
            "OTP notifications are still rejected first — rules cannot override that.",
        c.accentCyan
    )
    SectionCard("Your rules (${state.settings.parserRules.size})") {
        if (state.settings.parserRules.isEmpty()) Empty15("No custom rules. The built-in parser handles common UPI wording.")
        state.settings.parserRules.forEachIndexed { index, rule ->
            ToggleRow(rule.name.ifBlank { "Rule" },
                (rule.appPackage.ifBlank { "All toggled apps" }) + " • " + rule.amountRegex,
                rule.enabled, { on ->
                    vm.updateSettings { s -> s.copy(parserRules = s.parserRules.map {
                        if (it.id == rule.id) it.copy(enabled = on) else it }) }
                })
            Spacer(Modifier.height(6.dp))
            GhostSmallButton("Delete rule", {
                vm.updateSettings { s -> s.copy(parserRules = s.parserRules.filter { it.id != rule.id }) }
            }, Modifier.fillMaxWidth(), tint = c.error)
            if (index < state.settings.parserRules.lastIndex) Divider15()
        }
    }
    SectionCard("Add rule") {
        Field15(name, { name = it }, "Rule name")
        Spacer(Modifier.height(10.dp))
        Field15(pkg, { pkg = it }, "App package (blank = all toggled apps)")
        Spacer(Modifier.height(10.dp))
        Field15(amountRegex, { amountRegex = it }, "Amount regex (group 1 = amount)", singleLine = false)
        Spacer(Modifier.height(10.dp))
        Field15(utrRegex, { utrRegex = it }, "UTR regex (group 1 = UTR)", singleLine = false)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save Rule", onClick = {
            val valid = runCatching { Regex(amountRegex); Regex(utrRegex) }.isSuccess
            if (!valid) vm.reportError("Invalid regex — check brackets and escapes")
            else {
                vm.updateSettings {
                    it.copy(parserRules = it.parserRules + ParserRule(
                        UUID.randomUUID().toString(), name.trim(), pkg.trim(),
                        amountRegex.trim(), utrRegex.trim(), true))
                }
                name = ""; pkg = ""
                vm.showInfo("Parser rule saved")
            }
        }, modifier = Modifier.fillMaxWidth())
    }
    SectionCard("Test rules") {
        Field15(testText, { testText = it }, "Sample notification", singleLine = false)
        Spacer(Modifier.height(10.dp))
        GhostSmallButton("Run parser", {
            val parsed = Stage15Core.parseCreditNotification(
                pkg.ifBlank { KNOWN_UPI_APPS.first().first }, "Test", testText, state.settings.parserRules)
            testResult = if (parsed == null) "Rejected / no credit parsed"
                else "Parsed ${OwnerCore.formatMinor(parsed.amountMinor)} • UTR ${Stage15Core.maskUtr(parsed.utr)}"
        }, Modifier.fillMaxWidth())
        if (testResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15(testResult, c.confirmed)
        }
    }
}

@Composable
private fun OfflineQueueSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    LaunchedEffect(Unit) { vm.refreshLocalStage15Counts() }
    SectionCard("Offline evidence queue", "${state.stage15.queueCount} item(s) waiting to sync") {
        Text("Evidence is stored on-device first and sent when you are online and signed in. " +
            "Nothing is lost if the app is closed.", fontSize = 13.sp, color = c.textSecondary)
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PrimarySmallButton("Sync now", { vm.syncLocalProof() }, Modifier.weight(1f))
            GhostSmallButton("Clear queue", { vm.clearOfflineQueue() }, Modifier.weight(1f), tint = c.error)
        }
    }
    SectionCard("Diagnostics log (on-device, masked)") {
        if (state.stage15.diagnostics.isEmpty()) Empty15("No diagnostics yet.")
        else state.stage15.diagnostics.takeLast(40).reversed().forEach { line ->
            Text(line, fontSize = 11.sp, color = c.textSecondary)
            Spacer(Modifier.height(4.dp))
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostSmallButton("Copy log", {
                ShareExport.copyText(context, "PAYNEX diagnostics",
                    state.stage15.diagnostics.joinToString("\n"))
                vm.showInfo("Diagnostics copied")
            }, Modifier.weight(1f))
            GhostSmallButton("Clear log", { vm.clearDiagnostics() }, Modifier.weight(1f), tint = c.error)
        }
    }
}

@Composable
private fun DevicesSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    LaunchedEffect(Unit) { vm.loadDevices() }
    SectionCard("Signed-in devices", "Revoke a session you do not recognise") {
        when {
            !state.stage15.devicesLoaded -> Empty15("Loading devices…")
            state.stage15.devices.isEmpty() ->
                Empty15("No device list returned by the server yet. This phone's session is active.")
            else -> state.stage15.devices.forEachIndexed { index, device ->
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(device.label, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                        Text(
                            if (device.lastSeenAt.isNotBlank()) "Last seen ${OwnerCore.formatIst(device.lastSeenAt)}" else device.id,
                            fontSize = 12.sp, color = c.textMuted
                        )
                    }
                    if (device.current) Badge15("This device", c.confirmed)
                    else GhostSmallButton("Revoke", { vm.revokeDevice(device.id) }, tint = c.error)
                }
                if (index < state.stage15.devices.lastIndex) Divider15()
            }
        }
        Spacer(Modifier.height(12.dp))
        GhostSmallButton("Refresh devices", { vm.loadDevices() }, Modifier.fillMaxWidth())
    }
}

@Composable
private fun SandboxSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    SectionCard("Sandbox / test mode") {
        ToggleRow("Sandbox mode", "New orders are created as test (mode=test)", state.settings.sandboxMode,
            { vm.setSandboxMode(it) })
        Spacer(Modifier.height(10.dp))
        InfoBanner15(
            if (state.settings.sandboxMode)
                "TEST MODE is ON. Orders, simulator evidence and gateway test keys stay separate from live collections and caps."
            else "Live mode. Turn sandbox ON to practise the full flow — create order, simulate a notification, watch auto-confirm — without real money.",
            if (state.settings.sandboxMode) c.pending else c.accentCyan
        )
        Spacer(Modifier.height(10.dp))
        Text("Gateway test/live keys are managed in Developer → Gateway. " +
            "LocalProof simulator evidence is always marked test.",
            fontSize = 13.sp, color = c.textSecondary)
    }
}

@Composable
fun CustomersSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    SectionCard("Customers (${state.stage15.customers.size})", "From server when available, else derived from your orders") {
        if (state.stage15.customers.isEmpty()) {
            Empty15("No customers yet. Customers appear when orders carry a customer name/reference.")
        } else {
            state.stage15.customers.forEachIndexed { index, customer ->
                Column(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(customer.name, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Text("${customer.orderCount} orders • ${OwnerCore.formatMinor(customer.totalMinor)} confirmed" +
                                if (customer.lastAt.isNotBlank()) " • ${OwnerCore.formatIst(customer.lastAt)}" else "",
                                fontSize = 12.sp, color = c.textMuted)
                        }
                        if (customer.vip) { Badge15("VIP", c.pending); Spacer(Modifier.width(6.dp)) }
                        if (customer.blocked) Badge15("Blocked", c.error)
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GhostSmallButton(if (customer.vip) "Remove VIP" else "Mark VIP",
                            { vm.setCustomerFlag(customer.key, !customer.vip, null) }, Modifier.weight(1f))
                        GhostSmallButton(if (customer.blocked) "Unblock" else "Block",
                            { vm.setCustomerFlag(customer.key, null, !customer.blocked) },
                            Modifier.weight(1f), tint = if (customer.blocked) null else c.error)
                    }
                }
                if (index < state.stage15.customers.lastIndex) Divider15()
            }
        }
    }
}

@Composable
fun UnmatchedSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    var matchTarget by remember { mutableStateOf<String?>(null) }
    val openOrders = state.orders.filter { it.status == "pending" || it.status == "observed_paid" }
    SectionCard("Unmatched inbox (${state.stage15.unmatched.size})",
        "Notification payments that did not auto-match an order") {
        if (state.stage15.unmatched.isEmpty()) {
            Empty15("Inbox clear. Matched payments auto-confirm and never land here.")
        } else {
            state.stage15.unmatched.forEachIndexed { index, item ->
                Column(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(OwnerCore.formatMinor(item.amountMinor),
                                style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Text("${item.appLabel} • UTR ${item.utrMasked}" +
                                if (item.observedAt.isNotBlank()) " • ${OwnerCore.formatIst(item.observedAt)}" else "",
                                fontSize = 12.sp, color = c.textMuted)
                        }
                        Badge15(if (item.local) "On device" else "Server", c.observed)
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PrimarySmallButton("Match to order", { matchTarget = item.id }, Modifier.weight(1f))
                        GhostSmallButton("Dismiss", { vm.dismissUnmatched(item.id, item.local) },
                            Modifier.weight(1f), tint = c.error)
                    }
                }
                if (index < state.stage15.unmatched.lastIndex) Divider15()
            }
        }
    }
    if (matchTarget != null) {
        val item = state.stage15.unmatched.firstOrNull { it.id == matchTarget }
        AlertDialog(
            onDismissRequest = { matchTarget = null },
            title = { Text("Match payment") },
            text = {
                Column {
                    if (openOrders.isEmpty()) Text("No open orders to match. Create/keep an order pending first.")
                    openOrders.forEach { order ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                                .clip(PaynexTokens.RadiusButton)
                                .clickable {
                                    if (item != null) vm.matchUnmatched(item.id, order.id, item.local)
                                    matchTarget = null
                                }
                                .padding(vertical = 10.dp, horizontal = 6.dp)
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(order.reference, fontWeight = FontWeight.SemiBold)
                                Text(order.statusLabel, fontSize = 12.sp, color = c.textMuted)
                            }
                            Text(OwnerCore.formatMinor(order.payableAmountMinor), fontWeight = FontWeight.Bold)
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { matchTarget = null }) { Text("Cancel") } }
        )
    }
}
