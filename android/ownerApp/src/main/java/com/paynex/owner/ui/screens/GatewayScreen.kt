package com.paynex.owner.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.animateColorAsState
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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Link
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.VpnKey
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.GatewayKeyUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.delay

/**
 * Developer Gateway: apps, publishable/secret API keys and webhooks.
 * Secret values are returned by the server exactly once and are only ever
 * held in the one-time reveal dialog state — never stored on the device.
 */
@Composable
fun GatewayScreen(
    state: OwnerUiState,
    onBack: () -> Unit,
    onLoad: () -> Unit,
    onSelectApp: (String) -> Unit,
    onModeChange: (String) -> Unit,
    onCreateApp: (name: String, returnUrl: String, allowedOrigin: String) -> Unit,
    onCreateKey: (kind: String) -> Unit,
    onRotateKey: (String) -> Unit,
    onRevokeKey: (String) -> Unit,
    onSaveWebhook: (String) -> Unit,
    onRotateWebhookSecret: () -> Unit,
    onDismissSecret: () -> Unit,
    onClearError: () -> Unit
) {
    val c = LocalPaynexColors.current
    val gateway = state.gateway
    val selectedApp = gateway.selectedApp
    val modeLabel = if (gateway.mode == "live") "Live" else "Test"

    var createExpanded by remember { mutableStateOf(false) }
    var appName by remember { mutableStateOf("") }
    var returnUrl by remember { mutableStateOf("") }
    var allowedOrigin by remember { mutableStateOf("") }
    var pendingRotate by remember { mutableStateOf<GatewayKeyUi?>(null) }
    var pendingRevoke by remember { mutableStateOf<GatewayKeyUi?>(null) }
    var pendingWebhookRotate by remember { mutableStateOf(false) }
    var submittedAppName by remember { mutableStateOf("") }

    // Load on entering Gateway (ViewModel guards against double loads).
    LaunchedEffect(Unit) { onLoad() }
    // First visit with no apps: open the create form straight away.
    LaunchedEffect(gateway.loaded) {
        if (gateway.loaded && gateway.apps.isEmpty()) createExpanded = true
    }
    // Close + clear the create form only once the new app actually exists;
    // on failure the typed values stay put next to the error banner.
    LaunchedEffect(gateway.apps) {
        if (submittedAppName.isNotBlank() && gateway.apps.any { it.name == submittedAppName }) {
            submittedAppName = ""
            appName = ""
            returnUrl = ""
            allowedOrigin = ""
            createExpanded = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Back + title + refresh
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(
                shape = CircleShape,
                color = c.glassFill,
                border = BorderStroke(1.dp, c.glassBorder)
            ) {
                IconButton(onClick = onBack) {
                    Icon(
                        Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "Back to More",
                        tint = c.textPrimary
                    )
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text("Gateway", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
                Text(
                    "Apps, API keys & webhooks",
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.textMuted
                )
            }
            Surface(
                shape = CircleShape,
                color = c.glassFill,
                border = BorderStroke(1.dp, c.glassBorder)
            ) {
                IconButton(onClick = onLoad, enabled = !gateway.loading && !gateway.actionLoading) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Refresh gateway", tint = c.accentCyan)
                }
            }
        }

        StaggerIn(0) {
            PaynexHeroCard {
                Eyebrow("Developer Gateway", c.accentCyan)
                Spacer(Modifier.height(6.dp))
                Text(
                    "Collect on your website or app",
                    style = MaterialTheme.typography.titleLarge,
                    color = c.textPrimary
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    "Create an app, issue API keys, and receive signed webhooks. " +
                        "Payments still settle to your personal UPI and stay pending " +
                        "until you confirm them here — bank verified: No.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.textSecondary
                )
                Spacer(Modifier.height(14.dp))
                ModeToggle(mode = gateway.mode, onModeChange = onModeChange)
                Spacer(Modifier.height(10.dp))
                Text(
                    if (gateway.mode == "live") {
                        "Live mode: keys create real payment orders against your UPI."
                    } else {
                        "Test mode: build and verify your integration safely first."
                    },
                    fontSize = 12.sp,
                    color = if (gateway.mode == "live") c.pending else c.textMuted
                )
            }
        }

        gateway.error?.let { error ->
            Surface(
                shape = PaynexTokens.RadiusButton,
                color = c.error.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, c.error.copy(alpha = 0.45f)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(Icons.Rounded.Warning, contentDescription = null, tint = c.error, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(10.dp))
                    Text(error, style = MaterialTheme.typography.bodyMedium, color = c.error, modifier = Modifier.weight(1f))
                    TextButton(onClick = onClearError, modifier = Modifier.defaultMinSize(minHeight = 48.dp)) {
                        Text("Dismiss", color = c.error)
                    }
                }
            }
        }

        // ---- Apps ----
        StaggerIn(1) {
            PaynexSolidCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.VpnKey, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "Gateway Apps (${gateway.apps.size})",
                        style = MaterialTheme.typography.titleMedium,
                        color = c.textPrimary,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(
                        onClick = { createExpanded = !createExpanded },
                        modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                    ) {
                        Text(if (createExpanded) "Close" else "New app", color = c.accentCyan, fontWeight = FontWeight.Bold)
                    }
                }
                Spacer(Modifier.height(8.dp))
                when {
                    gateway.loading && gateway.apps.isEmpty() -> {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(20.dp),
                                color = c.accentCyan,
                                strokeWidth = 2.5.dp
                            )
                            Spacer(Modifier.width(12.dp))
                            Text("Loading gateway apps…", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                        }
                    }
                    gateway.apps.isEmpty() -> Text(
                        "No gateway app yet. Create your first app below to get API keys.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textMuted
                    )
                    else -> gateway.apps.forEachIndexed { idx, app ->
                        val selected = app.id == gateway.selectedAppId
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(PaynexTokens.RadiusButton)
                                .background(
                                    if (selected) c.accentCyan.copy(alpha = 0.12f) else c.glassFill
                                )
                                .border(
                                    1.dp,
                                    if (selected) c.accentCyan.copy(alpha = 0.55f) else c.glassBorder,
                                    PaynexTokens.RadiusButton
                                )
                                .clickable { onSelectApp(app.id) }
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    app.name,
                                    style = MaterialTheme.typography.titleMedium,
                                    color = c.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                val created = OwnerCore.formatIst(app.createdAt)
                                if (created.isNotBlank()) {
                                    Text("Created $created", fontSize = 11.sp, color = c.textMuted)
                                }
                                app.returnUrls.firstOrNull()?.let {
                                    Text(
                                        "Return: $it",
                                        fontSize = 11.sp,
                                        color = c.textMuted,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                app.allowedOrigins.firstOrNull()?.let {
                                    Text(
                                        "Origin: $it",
                                        fontSize = 11.sp,
                                        color = c.textMuted,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            if (selected) {
                                Icon(
                                    Icons.Rounded.CheckCircle,
                                    contentDescription = "Selected app",
                                    tint = c.accentCyan,
                                    modifier = Modifier.size(22.dp)
                                )
                            }
                        }
                        if (idx < gateway.apps.lastIndex) Spacer(Modifier.height(10.dp))
                    }
                }
            }
        }

        if (createExpanded) {
            StaggerIn(2) {
                PaynexSolidCard {
                    Eyebrow("Create App", c.accentCyan)
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        value = appName,
                        onValueChange = { appName = it },
                        label = { Text("App name *") },
                        placeholder = { Text("e.g. My Shop Website") },
                        singleLine = true,
                        shape = PaynexTokens.RadiusButton,
                        colors = paynexFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        value = returnUrl,
                        onValueChange = { returnUrl = it },
                        label = { Text("Return URL (optional)") },
                        placeholder = { Text("https://your-site.com/payment-done") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        shape = PaynexTokens.RadiusButton,
                        colors = paynexFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(
                        value = allowedOrigin,
                        onValueChange = { allowedOrigin = it },
                        label = { Text("Allowed origin (optional)") },
                        placeholder = { Text("https://your-site.com") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        shape = PaynexTokens.RadiusButton,
                        colors = paynexFieldColors(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Separate multiple URLs with commas. Return URL is where the payer " +
                            "lands after checkout; allowed origin restricts browser calls to your site.",
                        fontSize = 12.sp,
                        color = c.textMuted
                    )
                    Spacer(Modifier.height(14.dp))
                    PaynexPrimaryButton(
                        text = "Create gateway app",
                        onClick = {
                            submittedAppName = appName.trim()
                            onCreateApp(appName, returnUrl, allowedOrigin)
                        },
                        enabled = appName.isNotBlank(),
                        loading = gateway.actionLoading
                    )
                }
            }
        }

        if (selectedApp != null) {
            // ---- API keys ----
            StaggerIn(3) {
                PaynexSolidCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Rounded.Lock, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(
                            "API Keys • $modeLabel",
                            style = MaterialTheme.typography.titleMedium,
                            color = c.textPrimary
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        "Publishable keys are safe in your website/app frontend. " +
                            "Secret keys are server-only — never put one in frontend code, " +
                            "a mobile app, or share it with anyone.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textMuted
                    )
                    Spacer(Modifier.height(14.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        OutlinedButton(
                            onClick = { onCreateKey("publishable") },
                            enabled = !gateway.actionLoading,
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.accentCyan.copy(alpha = 0.55f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.accentCyan),
                            modifier = Modifier.weight(1f).height(52.dp)
                        ) {
                            Text("Publishable key", fontWeight = FontWeight.Bold, maxLines = 1)
                        }
                        OutlinedButton(
                            onClick = { onCreateKey("secret") },
                            enabled = !gateway.actionLoading,
                            shape = PaynexTokens.RadiusButton,
                            border = BorderStroke(1.dp, c.pending.copy(alpha = 0.6f)),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = c.pending),
                            modifier = Modifier.weight(1f).height(52.dp)
                        ) {
                            Text("Secret key", fontWeight = FontWeight.Bold, maxLines = 1)
                        }
                    }
                    if (gateway.actionLoading) {
                        Spacer(Modifier.height(12.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                color = c.accentCyan,
                                strokeWidth = 2.5.dp
                            )
                            Spacer(Modifier.width(10.dp))
                            Text("Working…", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    val modeKeys = gateway.keys.filter { it.mode == gateway.mode }
                    val otherModeCount = gateway.keys.size - modeKeys.size
                    if (modeKeys.isEmpty()) {
                        Text(
                            "No $modeLabel keys for ${selectedApp.name} yet.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = c.textMuted
                        )
                    } else {
                        modeKeys.forEachIndexed { idx, key ->
                            KeyRow(
                                key = key,
                                enabled = !gateway.actionLoading,
                                onRotate = { pendingRotate = key },
                                onRevoke = { pendingRevoke = key }
                            )
                            if (idx < modeKeys.lastIndex) HorizontalDivider(color = c.glassBorder)
                        }
                    }
                    if (otherModeCount > 0) {
                        Spacer(Modifier.height(10.dp))
                        Text(
                            "$otherModeCount ${if (gateway.mode == "live") "test" else "live"} key(s) hidden — switch the Test/Live toggle above to see them.",
                            fontSize = 12.sp,
                            color = c.textMuted
                        )
                    }
                    Spacer(Modifier.height(10.dp))
                    Text(
                        "Full keys are shown only once, right after creation or rotation. " +
                            "This list shows just the prefix and last 4 characters.",
                        fontSize = 12.sp,
                        color = c.textMuted
                    )
                }
            }

            // ---- Webhook ----
            StaggerIn(4) {
                WebhookCard(
                    state = state,
                    onSaveWebhook = onSaveWebhook,
                    onRotateSecret = { pendingWebhookRotate = true }
                )
            }
        }

        // ---- Security notes ----
        StaggerIn(5) {
            PaynexSolidCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Warning, contentDescription = null, tint = c.pending, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Keep secrets secret", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                }
                Spacer(Modifier.height(10.dp))
                SecurityLine("Secret keys and webhook secrets belong on your server only — never in frontend/JavaScript, a mobile app, or a public repo.")
                SecurityLine("If a secret leaks, rotate it here immediately; the old value stops working.")
                SecurityLine("Verify webhook signatures on your server before trusting an event, and never mark an order paid from a browser redirect alone.")
            }
        }
    }

    // ---- One-time secret reveal ----
    gateway.oneTimeSecret?.let { reveal ->
        SecretRevealDialog(
            title = reveal.title,
            value = reveal.value,
            isSecret = reveal.isSecret,
            onDismiss = onDismissSecret
        )
    }

    pendingRotate?.let { key ->
        ConfirmDialog(
            title = "Rotate this key?",
            body = "A new ${key.kind} key is created and shown once. The current key " +
                "(${maskedKey(key)}) stops working immediately — update your " +
                if (key.kind == "secret") "server before rotating." else "frontend after rotating.",
            confirmLabel = "Rotate key",
            onConfirm = {
                pendingRotate = null
                onRotateKey(key.id)
            },
            onDismiss = { pendingRotate = null }
        )
    }

    pendingRevoke?.let { key ->
        ConfirmDialog(
            title = "Revoke this key?",
            body = "Key ${maskedKey(key)} stops working immediately and cannot be restored. " +
                "Anything still using it will fail.",
            confirmLabel = "Revoke key",
            destructive = true,
            onConfirm = {
                pendingRevoke = null
                onRevokeKey(key.id)
            },
            onDismiss = { pendingRevoke = null }
        )
    }

    if (pendingWebhookRotate) {
        ConfirmDialog(
            title = "Rotate webhook secret?",
            body = "A new $modeLabel webhook secret is shown once and the old secret " +
                "stops working immediately. Update your server right away or webhook " +
                "signature verification will fail.",
            confirmLabel = "Rotate secret",
            onConfirm = {
                pendingWebhookRotate = false
                onRotateWebhookSecret()
            },
            onDismiss = { pendingWebhookRotate = false }
        )
    }
}

@Composable
private fun WebhookCard(
    state: OwnerUiState,
    onSaveWebhook: (String) -> Unit,
    onRotateSecret: () -> Unit
) {
    val c = LocalPaynexColors.current
    val gateway = state.gateway
    val modeLabel = if (gateway.mode == "live") "Live" else "Test"
    val webhook = gateway.webhooks.firstOrNull { it.mode == gateway.mode }

    // Reset the field when the owner switches app/mode or the saved URL changes.
    var urlInput by remember(gateway.selectedAppId, gateway.mode, webhook?.url) {
        mutableStateOf(webhook?.url.orEmpty())
    }

    PaynexSolidCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Link, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text(
                "Webhook • $modeLabel",
                style = MaterialTheme.typography.titleMedium,
                color = c.textPrimary,
                modifier = Modifier.weight(1f)
            )
            if (webhook != null) {
                StatusChip(
                    label = if (webhook.enabled) "Active" else "Disabled",
                    tint = if (webhook.enabled) c.confirmed else c.textMuted
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            "PAYNEX sends signed payment events to this URL on your server. " +
                "Verify the signature with your webhook secret before trusting an event.",
            style = MaterialTheme.typography.bodyMedium,
            color = c.textMuted
        )
        Spacer(Modifier.height(14.dp))
        OutlinedTextField(
            value = urlInput,
            onValueChange = { urlInput = it },
            label = { Text("$modeLabel webhook URL") },
            placeholder = { Text("https://your-server.com/paynex/webhook") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            shape = PaynexTokens.RadiusButton,
            colors = paynexFieldColors(),
            modifier = Modifier.fillMaxWidth()
        )
        Spacer(Modifier.height(14.dp))
        PaynexPrimaryButton(
            text = if (webhook == null) "Save webhook & get secret" else "Save webhook URL",
            onClick = { onSaveWebhook(urlInput) },
            enabled = urlInput.isNotBlank(),
            loading = gateway.actionLoading
        )
        Spacer(Modifier.height(10.dp))
        if (webhook != null) {
            OutlinedButton(
                onClick = onRotateSecret,
                enabled = !gateway.actionLoading,
                shape = PaynexTokens.RadiusButton,
                border = BorderStroke(1.dp, c.pending.copy(alpha = 0.6f)),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = c.pending),
                modifier = Modifier.fillMaxWidth().height(52.dp)
            ) {
                Text("Rotate webhook secret", fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "The secret itself is never shown in this list — it appears once when " +
                    "the webhook is first saved and once after each rotation.",
                fontSize = 12.sp,
                color = c.textMuted
            )
        } else {
            Text(
                "Save a webhook URL first — its signing secret is shown once at that moment.",
                fontSize = 12.sp,
                color = c.textMuted
            )
        }
    }
}

@Composable
private fun ModeToggle(mode: String, onModeChange: (String) -> Unit) {
    val c = LocalPaynexColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(PaynexTokens.RadiusPill)
            .background(c.glassFill)
            .border(1.dp, c.glassBorder, PaynexTokens.RadiusPill)
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        listOf("test" to "Test", "live" to "Live").forEach { (value, label) ->
            val selected = mode == value
            val bg by animateColorAsState(
                targetValue = when {
                    selected && value == "live" -> c.pending.copy(alpha = 0.85f)
                    selected -> c.accentCyan.copy(alpha = 0.85f)
                    else -> Color.Transparent
                },
                animationSpec = tween(durationMillis = 220),
                label = "gatewayModeBg"
            )
            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(44.dp)
                    .clip(PaynexTokens.RadiusPill)
                    .background(bg)
                    .clickable { onModeChange(value) },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    label,
                    fontWeight = FontWeight.Bold,
                    color = if (selected) PaynexTokens.OnAccent else c.textSecondary
                )
            }
        }
    }
}

@Composable
private fun KeyRow(
    key: GatewayKeyUi,
    enabled: Boolean,
    onRotate: () -> Unit,
    onRevoke: () -> Unit
) {
    val c = LocalPaynexColors.current
    val isSecret = key.kind == "secret"
    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background((if (isSecret) c.pending else c.accentCyan).copy(alpha = 0.12f))
                    .border(
                        1.dp,
                        (if (isSecret) c.pending else c.accentCyan).copy(alpha = 0.4f),
                        CircleShape
                    ),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    if (isSecret) Icons.Rounded.Lock else Icons.Rounded.VpnKey,
                    contentDescription = null,
                    tint = if (isSecret) c.pending else c.accentCyan,
                    modifier = Modifier.size(19.dp)
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    if (isSecret) "Secret key" else "Publishable key",
                    style = MaterialTheme.typography.titleMedium,
                    color = c.textPrimary
                )
                Text(
                    maskedKey(key),
                    fontFamily = FontFamily.Monospace,
                    fontSize = 12.sp,
                    color = c.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                val created = OwnerCore.formatIst(key.createdAt)
                if (created.isNotBlank()) {
                    Text("Created $created", fontSize = 11.sp, color = c.textMuted)
                }
                if (isSecret && !key.isRevoked) {
                    Text("Server-only — never in frontend code", fontSize = 11.sp, color = c.pending)
                }
            }
            StatusChip(
                label = if (key.isRevoked) "Revoked" else "Active",
                tint = if (key.isRevoked) c.error else c.confirmed
            )
        }
        if (!key.isRevoked) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                TextButton(
                    onClick = onRotate,
                    enabled = enabled,
                    modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                ) {
                    Text("Rotate", color = c.accentCyan, fontWeight = FontWeight.Bold)
                }
                TextButton(
                    onClick = onRevoke,
                    enabled = enabled,
                    modifier = Modifier.defaultMinSize(minHeight = 48.dp)
                ) {
                    Text("Revoke", color = c.error, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

private fun maskedKey(key: GatewayKeyUi): String {
    val prefix = key.prefix.ifBlank { if (key.kind == "secret") "sk" else "pk" }
    return if (key.last4.isNotBlank()) "$prefix••••${key.last4}" else "$prefix••••"
}

@Composable
private fun StatusChip(label: String, tint: Color) {
    Surface(
        shape = PaynexTokens.RadiusPill,
        color = tint.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.45f))
    ) {
        Text(
            label,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = tint,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
        )
    }
}

@Composable
private fun SecurityLine(text: String) {
    val c = LocalPaynexColors.current
    Row(modifier = Modifier.padding(vertical = 4.dp)) {
        Box(
            modifier = Modifier
                .padding(top = 7.dp)
                .size(6.dp)
                .clip(CircleShape)
                .background(c.pending)
        )
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
    }
}

@Composable
private fun SecretRevealDialog(
    title: String,
    value: String,
    isSecret: Boolean,
    onDismiss: () -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    var copied by remember(value) { mutableStateOf(false) }

    AlertDialog(
        // Shown once: force an explicit "I saved it" instead of an
        // accidental outside-tap losing the only copy.
        onDismissRequest = {},
        shape = PaynexTokens.RadiusHero,
        containerColor = c.surface,
        title = {
            Text(title, style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
        },
        text = {
            Column {
                Surface(
                    shape = PaynexTokens.RadiusButton,
                    color = c.pending.copy(alpha = 0.12f),
                    border = BorderStroke(1.dp, c.pending.copy(alpha = 0.45f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            Icons.Rounded.Warning,
                            contentDescription = null,
                            tint = c.pending,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.width(10.dp))
                        Text(
                            if (isSecret) {
                                "Shown only once. Copy it now and store it on your server. " +
                                    "Never share it, and never put it in frontend code or a mobile app."
                            } else {
                                "Shown only once here. Copy it now — this publishable key " +
                                    "is safe to use in your website/app frontend."
                            },
                            fontSize = 12.sp,
                            color = c.pending
                        )
                    }
                }
                Spacer(Modifier.height(14.dp))
                Surface(
                    shape = PaynexTokens.RadiusButton,
                    color = c.glassFill,
                    border = BorderStroke(1.dp, c.glassBorder),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    SelectionContainer {
                        Text(
                            value,
                            fontFamily = FontFamily.Monospace,
                            fontSize = 13.sp,
                            color = c.textPrimary,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)
                        )
                    }
                }
                Spacer(Modifier.height(14.dp))
                PaynexPrimaryButton(
                    text = if (copied) "Copied ✓" else "Copy",
                    onClick = {
                        copyText(context, title, value)
                        copied = true
                    }
                )
                if (!copied) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "After you close this, the full value cannot be shown again.",
                        fontSize = 12.sp,
                        color = c.textMuted
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = onDismiss,
                modifier = Modifier.defaultMinSize(minHeight = 48.dp)
            ) {
                Text("I saved it", color = c.accentCyan, fontWeight = FontWeight.Bold)
            }
        }
    )
}

@Composable
private fun ConfirmDialog(
    title: String,
    body: String,
    confirmLabel: String,
    destructive: Boolean = false,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    val c = LocalPaynexColors.current
    AlertDialog(
        onDismissRequest = onDismiss,
        shape = PaynexTokens.RadiusHero,
        containerColor = c.surface,
        title = { Text(title, style = MaterialTheme.typography.titleLarge, color = c.textPrimary) },
        text = { Text(body, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.defaultMinSize(minHeight = 48.dp)) {
                Text(
                    confirmLabel,
                    color = if (destructive) c.error else c.accentCyan,
                    fontWeight = FontWeight.Bold
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.defaultMinSize(minHeight = 48.dp)) {
                Text("Cancel", color = c.textMuted)
            }
        }
    )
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
