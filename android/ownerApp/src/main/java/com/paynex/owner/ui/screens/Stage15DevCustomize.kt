package com.paynex.owner.ui.screens

import android.app.Activity
import android.content.ContextWrapper
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.OwnerViewModel
import com.paynex.owner.ShareExport
import com.paynex.owner.Stage15Core
import com.paynex.owner.VoiceTts
import com.paynex.owner.ui.components.QrCodeCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import java.time.Instant

private fun ContextWrapper.findFragmentActivity(): FragmentActivity? {
    var ctx: android.content.Context = this
    while (ctx is ContextWrapper) {
        if (ctx is FragmentActivity) return ctx
        ctx = ctx.baseContext
    }
    return null
}

fun promptBiometric(
    context: android.content.Context,
    title: String,
    subtitle: String,
    onSuccess: () -> Unit,
    onError: (String) -> Unit
) {
    val activity = (context as? ContextWrapper)?.findFragmentActivity()
    if (activity == null) { onError("Biometric unavailable in this context"); return }
    val manager = BiometricManager.from(context)
    val can = manager.canAuthenticate(
        BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
    )
    if (can != BiometricManager.BIOMETRIC_SUCCESS) {
        onError("Biometric not set up on this phone (code $can). Use PIN.")
        return
    }
    val prompt = BiometricPrompt(
        activity,
        ContextCompat.getMainExecutor(context),
        object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = onSuccess()
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) =
                onError(errString.toString())
        }
    )
    prompt.authenticate(
        BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle)
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            .build()
    )
}

@Composable
fun DeveloperSection(state: OwnerUiState, vm: OwnerViewModel, onOpenGateway: () -> Unit) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var hmacSecret by remember { mutableStateOf("") }
    var hmacPayload by remember { mutableStateOf("{\"event\":\"order.confirmed\",\"order_id\":\"test\"}") }
    var hmacResult by remember { mutableStateOf("") }
    var playgroundMethod by remember { mutableStateOf("GET") }
    var playgroundPath by remember { mutableStateOf("/api/v1/owner/dashboard/stats") }
    var playgroundBody by remember { mutableStateOf("") }

    SectionCard("Gateway", "Apps, API keys & webhooks (existing screen)") {
        PrimarySmallButton("Open Gateway", onOpenGateway, Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        Text("Mode: ${state.gateway.mode} • Apps: ${state.gateway.apps.size}" +
            (state.gateway.selectedApp?.let { " • Selected: ${it.name}" } ?: ""),
            fontSize = 12.sp, color = c.textMuted)
    }

    SectionCard("Health ping", state.baseUrl) {
        if (state.stage15.healthText.isNotBlank()) {
            InfoBanner15(state.stage15.healthText,
                if (state.stage15.healthLatencyMs >= 0) c.confirmed else c.error)
            Spacer(Modifier.height(10.dp))
        }
        PrimarySmallButton("Ping server", { vm.healthPing() }, Modifier.fillMaxWidth())
    }

    SectionCard("HMAC tester", "SHA-256 webhook signature, computed on-device") {
        Field15(hmacSecret, { hmacSecret = it }, "Webhook secret", password = true)
        Spacer(Modifier.height(10.dp))
        Field15(hmacPayload, { hmacPayload = it }, "Payload (raw body)", singleLine = false)
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PrimarySmallButton("Compute HMAC", {
                hmacResult = if (hmacSecret.isBlank()) "Enter the webhook secret first"
                else Stage15Core.hmacSha256Hex(hmacSecret, hmacPayload)
            }, Modifier.weight(1f))
            GhostSmallButton("With timestamp", {
                val ts = Instant.now().epochSecond
                hmacResult = if (hmacSecret.isBlank()) "Enter the webhook secret first"
                else "t=$ts\n" + Stage15Core.hmacSha256Hex(hmacSecret, "$ts.$hmacPayload")
            }, Modifier.weight(1f))
        }
        if (hmacResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            Text(hmacResult, fontSize = 12.sp, color = c.accentCyan)
            Spacer(Modifier.height(8.dp))
            GhostSmallButton("Copy signature", {
                ShareExport.copyText(context, "HMAC", hmacResult); vm.showInfo("Signature copied")
            }, Modifier.fillMaxWidth())
        }
    }

    SectionCard("Webhook logs", "Delivery attempts & retry") {
        if (!state.stage15.webhookLogsLoaded) {
            GhostSmallButton("Load webhook logs", { vm.loadWebhookLogs() }, Modifier.fillMaxWidth())
        } else if (state.stage15.webhookLogs.isEmpty()) {
            Empty15("No webhook logs returned. Logs appear after gateway events fire.")
            Spacer(Modifier.height(8.dp))
            GhostSmallButton("Reload", { vm.loadWebhookLogs() }, Modifier.fillMaxWidth())
        } else {
            state.stage15.webhookLogs.forEachIndexed { index, log ->
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(log.event.ifBlank { "webhook" }, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                        Text("${log.status} • attempts ${log.attempts}" +
                            if (log.createdAt.isNotBlank()) " • ${OwnerCore.formatIst(log.createdAt)}" else "" +
                            if (log.detail.isNotBlank()) "\n${log.detail}" else "",
                            fontSize = 12.sp, color = c.textMuted)
                    }
                    GhostSmallButton("Retry", { vm.retryWebhookLog(log.id) })
                }
                if (index < state.stage15.webhookLogs.lastIndex) Divider15()
            }
            Spacer(Modifier.height(8.dp))
            GhostSmallButton("Reload logs", { vm.loadWebhookLogs() }, Modifier.fillMaxWidth())
        }
    }

    SectionCard("API playground", "Owner session only • path must start with /api/") {
        ChipRow15(listOf("GET" to "GET", "POST" to "POST", "PATCH" to "PATCH", "PUT" to "PUT", "DELETE" to "DELETE"),
            playgroundMethod) { playgroundMethod = it }
        Spacer(Modifier.height(10.dp))
        Field15(playgroundPath, { playgroundPath = it }, "Path")
        Spacer(Modifier.height(10.dp))
        Field15(playgroundBody, { playgroundBody = it }, "JSON body (optional)", singleLine = false)
        Spacer(Modifier.height(10.dp))
        PrimarySmallButton("Send request", {
            vm.apiPlayground(playgroundMethod, playgroundPath, playgroundBody)
        }, Modifier.fillMaxWidth())
        if (state.stage15.playgroundResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            Text(state.stage15.playgroundResult, fontSize = 11.sp, color = c.textSecondary)
            Spacer(Modifier.height(8.dp))
            GhostSmallButton("Copy response", {
                ShareExport.copyText(context, "API response", state.stage15.playgroundResult)
                vm.showInfo("Response copied")
            }, Modifier.fillMaxWidth())
        }
    }

    SectionCard("Diagnostics console", "On-device log (masked)") {
        if (state.stage15.diagnostics.isEmpty()) Empty15("No diagnostics yet.")
        else state.stage15.diagnostics.takeLast(25).reversed().forEach { line ->
            Text(line, fontSize = 11.sp, color = c.textSecondary)
            Spacer(Modifier.height(4.dp))
        }
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostSmallButton("Refresh", { vm.refreshLocalStage15Counts() }, Modifier.weight(1f))
            GhostSmallButton("Copy", {
                ShareExport.copyText(context, "Diagnostics", state.stage15.diagnostics.joinToString("\n"))
                vm.showInfo("Diagnostics copied")
            }, Modifier.weight(1f))
            GhostSmallButton("Clear", { vm.clearDiagnostics() }, Modifier.weight(1f), tint = c.error)
        }
    }

    SectionCard("Idempotency inspector", "Keys the server has seen for safe retries") {
        GhostSmallButton("Inspect keys", { vm.loadIdempotency() }, Modifier.fillMaxWidth())
        if (state.stage15.idempotencyResult.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            Text(state.stage15.idempotencyResult, fontSize = 11.sp, color = c.textSecondary)
        }
    }

    SectionCard("Embed snippets", "Copy-paste checkout integration") {
        val appId = state.gateway.selectedAppId
        Stage15Core.embedSnippets(state.baseUrl, appId).forEachIndexed { index, (title, code) ->
            Text(title, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Spacer(Modifier.height(6.dp))
            Text(code, fontSize = 11.sp, color = c.textSecondary)
            Spacer(Modifier.height(8.dp))
            GhostSmallButton("Copy $title", {
                ShareExport.copyText(context, title, code); vm.showInfo("$title copied")
            }, Modifier.fillMaxWidth())
            if (index < 3) Divider15()
        }
        if (appId.isBlank()) {
            Spacer(Modifier.height(8.dp))
            Text("Tip: select a Gateway app first so snippets carry your real app ID.",
                fontSize = 12.sp, color = c.pending)
        }
    }
}

@Composable
fun CustomizeSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val settings = state.settings
    var targetInput by remember(settings.dailyTargetMinor) {
        mutableStateOf(if (settings.dailyTargetMinor > 0) (settings.dailyTargetMinor / 100).toString() else "")
    }
    var dailyCapInput by remember(settings.dailyCapMinor) {
        mutableStateOf(if (settings.dailyCapMinor > 0) (settings.dailyCapMinor / 100).toString() else "")
    }
    var monthlyCapInput by remember(settings.monthlyCapMinor) {
        mutableStateOf(if (settings.monthlyCapMinor > 0) (settings.monthlyCapMinor / 100).toString() else "")
    }
    var brandName by remember(settings.checkoutBrandName) { mutableStateOf(settings.checkoutBrandName) }
    var brandMessage by remember(settings.checkoutMessage) { mutableStateOf(settings.checkoutMessage) }
    var qrTitle by remember(settings.qrCardTitle) { mutableStateOf(settings.qrCardTitle) }
    var qrFooter by remember(settings.qrCardFooter) { mutableStateOf(settings.qrCardFooter) }
    var receiptFooter by remember(settings.receiptFooter) { mutableStateOf(settings.receiptFooter) }

    SectionCard("Appearance") {
        ToggleRow("Dark theme", "Navy glass (default)", state.darkTheme, { vm.toggleTheme() })
        Divider15()
        ToggleRow("AMOLED black", "True-black background for OLED phones", settings.amoled,
            { vm.updateSettings { s -> s.copy(amoled = it) } })
        Divider15()
        Text("Accent colour", style = MaterialTheme.typography.bodyLarge, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            listOf(
                0xFF00D0FFL to "Cyan", 0xFFA6E22EL to "Lime", 0xFF1597E5L to "Blue",
                0xFF19D3FFL to "Sky", 0xFFFF8A00L to "Orange", 0xFFB9F477L to "Mint"
            ).forEach { (argb, label) ->
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        modifier = Modifier.size(42.dp).clip(CircleShape)
                            .background(Color(argb.toInt()))
                            .border(
                                width = if (settings.accentArgb == argb) 3.dp else 1.dp,
                                color = if (settings.accentArgb == argb) c.textPrimary else c.glassBorder,
                                shape = CircleShape
                            )
                            .clickable { vm.updateSettings { it.copy(accentArgb = argb) } }
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(label, fontSize = 10.sp, color = c.textMuted)
                }
            }
        }
        Divider15()
        Text("Glass intensity ${(settings.glassIntensity * 100).toInt()}%",
            style = MaterialTheme.typography.bodyLarge, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
        Slider(
            value = settings.glassIntensity,
            onValueChange = { v -> vm.updateSettings { it.copy(glassIntensity = v) } },
            valueRange = 0.4f..1.6f,
            colors = SliderDefaults.colors(thumbColor = c.accentCyan, activeTrackColor = c.accentCyan)
        )
    }

    SectionCard("Home layout", "Reorder or hide Home sections") {
        settings.homeLayoutOrder.forEachIndexed { index, section ->
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(section.replace('_', ' ').replaceFirstChar { it.uppercase() },
                    style = MaterialTheme.typography.bodyLarge, color = c.textPrimary,
                    modifier = Modifier.weight(1f))
                GhostSmallButton("↑", {
                    if (index > 0) vm.updateSettings { s ->
                        val list = s.homeLayoutOrder.toMutableList()
                        val tmp = list[index - 1]; list[index - 1] = list[index]; list[index] = tmp
                        s.copy(homeLayoutOrder = list)
                    }
                })
                Spacer(Modifier.width(6.dp))
                GhostSmallButton("↓", {
                    if (index < settings.homeLayoutOrder.lastIndex) vm.updateSettings { s ->
                        val list = s.homeLayoutOrder.toMutableList()
                        val tmp = list[index + 1]; list[index + 1] = list[index]; list[index] = tmp
                        s.copy(homeLayoutOrder = list)
                    }
                })
                Spacer(Modifier.width(6.dp))
                GhostSmallButton(if (section in settings.homeHiddenSections) "Show" else "Hide", {
                    vm.updateSettings { s ->
                        s.copy(homeHiddenSections = if (section in s.homeHiddenSections)
                            s.homeHiddenSections - section else s.homeHiddenSections + section)
                    }
                })
            }
            Spacer(Modifier.height(6.dp))
        }
        ToggleRow("Notification ticker", "Rotating recent activity on Home", settings.tickerEnabled,
            { vm.updateSettings { s -> s.copy(tickerEnabled = it) } })
    }

    SectionCard("Daily target & caps") {
        Field15(targetInput, { targetInput = it }, "Daily target (INR, 0 = off)", keyboardType = KeyboardType.Number)
        Spacer(Modifier.height(10.dp))
        Field15(dailyCapInput, { dailyCapInput = it }, "Daily cap (INR, blank = server)", keyboardType = KeyboardType.Number)
        Spacer(Modifier.height(10.dp))
        Field15(monthlyCapInput, { monthlyCapInput = it }, "Monthly cap (INR, blank = server)", keyboardType = KeyboardType.Number)
        Spacer(Modifier.height(12.dp))
        Text("Paise rule", style = MaterialTheme.typography.bodyLarge, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        ChipRow15(listOf("exact" to "Exact amount", "unique_offset" to "Unique paise offset"),
            settings.paiseMode) { mode -> vm.updateSettings { it.copy(paiseMode = mode) } }
        Spacer(Modifier.height(8.dp))
        Text("Unique paise offset adds 1–99 paise so notification matching is unambiguous. " +
            "Exact keeps the round amount.", fontSize = 12.sp, color = c.textMuted)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save target & rules", {
            vm.updateSettings {
                it.copy(
                    dailyTargetMinor = (targetInput.toLongOrNull() ?: 0L) * 100,
                    dailyCapMinor = (dailyCapInput.toLongOrNull() ?: 0L) * 100,
                    monthlyCapMinor = (monthlyCapInput.toLongOrNull() ?: 0L) * 100
                )
            }
            vm.saveCapPaiseRules()
        }, Modifier.fillMaxWidth())
    }

    SectionCard("Checkout branding", "Shown on hosted checkout / payment links") {
        Field15(brandName, { brandName = it }, "Brand name")
        Spacer(Modifier.height(10.dp))
        Field15(brandMessage, { brandMessage = it }, "Checkout message")
        Spacer(Modifier.height(10.dp))
        Text("Brand colour", style = MaterialTheme.typography.bodyLarge, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            listOf(0xFF00D0FFL, 0xFFA6E22EL, 0xFF1597E5L, 0xFFFF8A00L).forEach { argb ->
                Box(
                    modifier = Modifier.size(38.dp).clip(CircleShape)
                        .background(Color(argb.toInt()))
                        .border(
                            width = if (settings.checkoutBrandColorArgb == argb) 3.dp else 1.dp,
                            color = if (settings.checkoutBrandColorArgb == argb) c.textPrimary else c.glassBorder,
                            shape = CircleShape
                        )
                        .clickable { vm.updateSettings { it.copy(checkoutBrandColorArgb = argb) } }
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save branding", {
            vm.updateSettings { it.copy(checkoutBrandName = brandName.trim(), checkoutMessage = brandMessage.trim()) }
            vm.saveCheckoutBranding()
        }, Modifier.fillMaxWidth())
    }

    SectionCard("QR card customizer") {
        Field15(qrTitle, { qrTitle = it }, "Card title")
        Spacer(Modifier.height(10.dp))
        Field15(qrFooter, { qrFooter = it }, "Card footer")
        Spacer(Modifier.height(10.dp))
        ToggleRow("Show amount on card", "Large amount under the QR", settings.qrShowAmount,
            { vm.updateSettings { s -> s.copy(qrShowAmount = it) } })
        Spacer(Modifier.height(12.dp))
        val previewPayload = runCatching {
            val active = settings.activeUpi(state.profile.upiId, state.profile.payeeName)
            OwnerCore.buildUpiIntent(active.upiId, active.payeeName, 10000, "PAYNEX-PREVIEW")
        }.getOrDefault("")
        if (previewPayload.isNotBlank()) {
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                QrCodeCard(payload = previewPayload)
            }
            Spacer(Modifier.height(8.dp))
            Text("${qrTitle.ifBlank { "Scan to pay" }} • ${if (settings.qrShowAmount) "₹100.00 • " else ""}${qrFooter}",
                fontSize = 12.sp, color = c.textMuted)
        }
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save QR card", {
            vm.updateSettings { it.copy(qrCardTitle = qrTitle.trim(), qrCardFooter = qrFooter.trim()) }
            vm.showInfo("QR card saved")
        }, Modifier.fillMaxWidth())
    }

    SectionCard("Voice (TTS)") {
        ToggleRow("Voice announcements", "Auto-confirm & review alerts", settings.ttsEnabled,
            { vm.updateSettings { s -> s.copy(ttsEnabled = it) } })
        Spacer(Modifier.height(10.dp))
        ChipRow15(listOf("en-IN" to "English (India)", "hi-IN" to "Hindi", "as-IN" to "Assamese"),
            settings.ttsLanguage) { lang -> vm.updateSettings { it.copy(ttsLanguage = lang) } }
        Spacer(Modifier.height(10.dp))
        Text("Speech rate ${"%.1f".format(settings.ttsRate)}x", color = c.textPrimary)
        Slider(value = settings.ttsRate,
            onValueChange = { v -> vm.updateSettings { it.copy(ttsRate = v) } },
            valueRange = 0.5f..2.0f,
            colors = SliderDefaults.colors(thumbColor = c.accentCyan, activeTrackColor = c.accentCyan))
        Text("Pitch ${"%.1f".format(settings.ttsPitch)}", color = c.textPrimary)
        Slider(value = settings.ttsPitch,
            onValueChange = { v -> vm.updateSettings { it.copy(ttsPitch = v) } },
            valueRange = 0.5f..2.0f,
            colors = SliderDefaults.colors(thumbColor = c.accentCyan, activeTrackColor = c.accentCyan))
        GhostSmallButton("Test voice", {
            val testSettings = settings.copy(ttsEnabled = true)
            VoiceTts.speak(context, "Payment received 250 rupees. Auto-confirmed. Notification matched.", testSettings)
        }, Modifier.fillMaxWidth())
    }

    SectionCard("Receipt template") {
        ChipRow15(listOf("classic" to "Classic", "minimal" to "Minimal", "detailed" to "Detailed"),
            settings.receiptTemplate) { t -> vm.updateSettings { it.copy(receiptTemplate = t) } }
        Spacer(Modifier.height(10.dp))
        Field15(receiptFooter, { receiptFooter = it }, "Receipt footer")
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save receipt template", {
            vm.updateSettings { it.copy(receiptFooter = receiptFooter.trim()) }
            vm.showInfo("Receipt template saved")
        }, Modifier.fillMaxWidth())
    }
}

@Composable
fun AppLockSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var pin by remember { mutableStateOf("") }
    var confirmPin by remember { mutableStateOf("") }
    var currentPin by remember { mutableStateOf("") }
    val settings = state.settings

    SectionCard("App lock", "Protects the owner app on this phone") {
        ToggleRow("App lock", "Require unlock when opening PAYNEX", settings.appLockEnabled, { on ->
            if (on && settings.pinHash.isBlank()) vm.reportError("Set a PIN first, then enable app lock")
            else vm.updateSettings { it.copy(appLockEnabled = on) }
        })
        Divider15()
        ToggleRow("Biometric unlock", "Fingerprint / face, PIN as fallback", settings.appLockBiometric,
            { vm.updateSettings { s -> s.copy(appLockBiometric = it) } })
        Spacer(Modifier.height(10.dp))
        GhostSmallButton("Test biometric", {
            promptBiometric(context, "PAYNEX ONE", "Test biometric unlock",
                onSuccess = { vm.showInfo("Biometric OK") },
                onError = { vm.reportError(it) })
        }, Modifier.fillMaxWidth())
    }
    SectionCard(if (settings.pinHash.isBlank()) "Set PIN" else "Change PIN",
        "4–8 digits • stored only as a salted PBKDF2 hash") {
        if (settings.pinHash.isNotBlank()) {
            Field15(currentPin, { currentPin = it }, "Current PIN", keyboardType = KeyboardType.NumberPassword, password = true)
            Spacer(Modifier.height(10.dp))
        }
        Field15(pin, { pin = it }, "New PIN", keyboardType = KeyboardType.NumberPassword, password = true)
        Spacer(Modifier.height(10.dp))
        Field15(confirmPin, { confirmPin = it }, "Confirm PIN", keyboardType = KeyboardType.NumberPassword, password = true)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Save PIN", {
            when {
                settings.pinHash.isNotBlank() && !Stage15Core.verifyPin(currentPin, settings.pinHash) ->
                    vm.reportError("Current PIN is wrong")
                pin.length !in 4..8 || !pin.all { it.isDigit() } ->
                    vm.reportError("PIN must be 4–8 digits")
                pin != confirmPin -> vm.reportError("PINs do not match")
                else -> {
                    vm.updateSettings { it.copy(pinHash = Stage15Core.hashPin(pin)) }
                    pin = ""; confirmPin = ""; currentPin = ""
                    vm.showInfo("PIN saved")
                }
            }
        }, Modifier.fillMaxWidth())
        if (settings.pinHash.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            GhostSmallButton("Remove PIN & disable lock", {
                if (Stage15Core.verifyPin(currentPin, settings.pinHash)) {
                    vm.updateSettings { it.copy(pinHash = "", appLockEnabled = false) }
                    currentPin = ""
                    vm.showInfo("PIN removed")
                } else vm.reportError("Enter current PIN to remove it")
            }, Modifier.fillMaxWidth(), tint = c.error)
        }
    }
}

@Composable
fun BackupSection(state: OwnerUiState, vm: OwnerViewModel) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var password by remember { mutableStateOf("") }
    var pendingRestore by remember { mutableStateOf<String?>(null) }

    val exportLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        try {
            val envelope = Stage15Core.encryptBackup(vm.buildBackupJson(), password)
            context.contentResolver.openOutputStream(uri)?.use { it.write(envelope.toByteArray()) }
                ?: throw IllegalStateException("Could not open file")
            vm.showInfo("Encrypted backup exported")
        } catch (e: Exception) {
            vm.reportError("Export failed: ${e.message}")
        }
    }
    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        try {
            val text = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                ?: throw IllegalStateException("Could not read file")
            pendingRestore = text
            vm.showInfo("Backup file loaded — enter its password and tap Restore")
        } catch (e: Exception) {
            vm.reportError("Import failed: ${e.message}")
        }
    }

    SectionCard("Encrypted backup", "Settings, presets, UPI profiles, rules — never tokens or PIN") {
        Text("AES-256-GCM with a password-derived key (PBKDF2). Keep the password safe; " +
            "without it the backup cannot be opened.", fontSize = 13.sp, color = c.textSecondary)
        Spacer(Modifier.height(12.dp))
        Field15(password, { password = it }, "Backup password (min 6 characters)", password = true)
        Spacer(Modifier.height(12.dp))
        PrimarySmallButton("Export encrypted backup", {
            if (password.length < 6) vm.reportError("Backup password must be at least 6 characters")
            else exportLauncher.launch("paynex-owner-backup.json")
        }, Modifier.fillMaxWidth())
        Spacer(Modifier.height(10.dp))
        GhostSmallButton("Choose backup file to restore", {
            importLauncher.launch(arrayOf("application/json", "text/plain", "*/*"))
        }, Modifier.fillMaxWidth())
        if (pendingRestore != null) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15("Backup file ready. Restore replaces settings on this device (PIN/lock kept).", c.pending)
            Spacer(Modifier.height(10.dp))
            PrimarySmallButton("Restore now", {
                try {
                    val plain = Stage15Core.decryptBackup(pendingRestore!!, password)
                    if (vm.restoreBackupJson(plain)) pendingRestore = null
                    else vm.reportError("Backup content not recognised")
                } catch (e: Exception) {
                    vm.reportError("Wrong password or corrupted backup")
                }
            }, Modifier.fillMaxWidth())
        }
    }
}

@androidx.compose.runtime.Composable
fun AppLockGate(state: OwnerUiState, vm: OwnerViewModel, onUnlocked: () -> Unit) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var pin by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    androidx.compose.foundation.layout.Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Spacer(Modifier.height(80.dp))
        com.paynex.owner.ui.components.PaynexLogoImage(modifier = Modifier.size(84.dp))
        Spacer(Modifier.height(20.dp))
        Text("PAYNEX ONE locked", style = MaterialTheme.typography.titleLarge, color = c.textPrimary,
            fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.height(6.dp))
        Text("Unlock with biometric or your PIN", fontSize = 13.sp, color = c.textMuted)
        Spacer(Modifier.height(24.dp))
        if (state.settings.appLockBiometric) {
            PrimarySmallButton("Unlock with biometric", {
                promptBiometric(context, "PAYNEX ONE", "Unlock owner app",
                    onSuccess = onUnlocked,
                    onError = { error = it })
            }, Modifier.fillMaxWidth())
            Spacer(Modifier.height(16.dp))
        }
        Field15(pin, { pin = it }, "PIN", keyboardType = KeyboardType.NumberPassword, password = true)
        if (error.isNotBlank()) {
            Spacer(Modifier.height(10.dp))
            InfoBanner15(error, c.error)
        }
        Spacer(Modifier.height(16.dp))
        GhostSmallButton("Unlock with PIN", {
            if (Stage15Core.verifyPin(pin, state.settings.pinHash)) onUnlocked()
            else error = "Wrong PIN"
        }, Modifier.fillMaxWidth())
    }
}
