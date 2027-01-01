package com.paynex.owner.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexLogoImage
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens

@Composable
fun SplashScreen() {
    val c = LocalPaynexColors.current
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(c.bgBrush)
            .padding(20.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            PaynexLogoImage(
                modifier = Modifier
                    .size(156.dp)
                    .clip(PaynexTokens.RadiusHero)
            )
            Spacer(Modifier.height(16.dp))
            Text(
                text = "Pay • Manage • Grow",
                style = MaterialTheme.typography.titleMedium,
                color = c.textSecondary
            )
            Spacer(Modifier.height(24.dp))
            CircularProgressIndicator(
                color = c.accentCyan,
                strokeWidth = 3.dp,
                modifier = Modifier.size(28.dp)
            )
        }
    }
}

@Composable
fun LoginScreen(
    state: OwnerUiState,
    onSelectBaseUrl: (String) -> Unit,
    onGoogleSignInClick: () -> Unit,
    onAdminKeySignIn: (String) -> Unit,
    onClearError: () -> Unit
) {
    val c = LocalPaynexColors.current
    var showAdminKey by remember { mutableStateOf(false) }
    var adminKey by remember { mutableStateOf("") }
    var showKeyText by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(c.bgBrush)
            .systemBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Spacer(Modifier.height(16.dp))
        PaynexLogoImage(
            modifier = Modifier
                .size(128.dp)
                .clip(PaynexTokens.RadiusHero)
        )
        Spacer(Modifier.height(12.dp))
        Text("PAYNEX ONE", style = MaterialTheme.typography.headlineMedium, color = c.textPrimary)
        Text("Pay • Manage • Grow", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
        Spacer(Modifier.height(24.dp))

        if (!state.errorMessage.isNullOrBlank()) {
            Surface(
                modifier = Modifier.fillMaxWidth().padding(bottom = 16.dp),
                shape = PaynexTokens.RadiusCard,
                color = c.error.copy(alpha = 0.14f),
                border = BorderStroke(1.dp, c.error.copy(alpha = 0.45f))
            ) {
                Row(
                    modifier = Modifier.padding(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = state.errorMessage,
                        color = c.error,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f)
                    )
                    TextButton(onClick = onClearError) {
                        Text("Dismiss", color = c.textPrimary)
                    }
                }
            }
        }

        PaynexSolidCard {
            Text("Owner Sign-In", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
            Spacer(Modifier.height(4.dp))
            Text(
                "Personal UPI collection into your own UPI ID. Money goes directly from payer to you. PAYNEX never holds funds.",
                style = MaterialTheme.typography.bodyMedium,
                color = c.textSecondary
            )
            Spacer(Modifier.height(16.dp))

            Text("Pinned Server", style = MaterialTheme.typography.labelMedium, color = c.textMuted)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val isStaging = state.baseUrl == OwnerCore.DEFAULT_STAGING_BASE
                FilterChip(
                    selected = isStaging,
                    onClick = { onSelectBaseUrl(OwnerCore.DEFAULT_STAGING_BASE) },
                    label = { Text("Staging (Stage 1)") }
                )
                FilterChip(
                    selected = !isStaging,
                    onClick = { onSelectBaseUrl(OwnerCore.DEFAULT_PROD_BASE) },
                    label = { Text("Production") }
                )
            }
            Spacer(Modifier.height(16.dp))

            PaynexPrimaryButton(
                text = "Continue with Google",
                onClick = onGoogleSignInClick,
                loading = state.loading
            )
            Spacer(Modifier.height(12.dp))

            TextButton(
                onClick = { showAdminKey = !showAdminKey },
                modifier = Modifier.align(Alignment.CenterHorizontally).defaultMinSize(minHeight = 48.dp)
            ) {
                Text(
                    if (showAdminKey) "Hide Admin Key Fallback" else "Use Admin Key Fallback",
                    color = c.accentCyan,
                    fontWeight = FontWeight.SemiBold
                )
            }

            if (showAdminKey) {
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = adminKey,
                    onValueChange = { adminKey = it },
                    label = { Text("64-char Hex Admin Key") },
                    singleLine = true,
                    visualTransformation = if (showKeyText) VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
                    trailingIcon = {
                        IconButton(onClick = { showKeyText = !showKeyText }) {
                            Icon(
                                if (showKeyText) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                                contentDescription = "Toggle key visibility"
                            )
                        }
                    },
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(12.dp))
                OutlinedButton(
                    onClick = { onAdminKeySignIn(adminKey) },
                    enabled = !state.loading && adminKey.isNotBlank(),
                    shape = PaynexTokens.RadiusButton,
                    modifier = Modifier.fillMaxWidth().height(52.dp)
                ) {
                    Text("Sign In with Admin Key", fontWeight = FontWeight.Bold)
                }
            }
        }

        Spacer(Modifier.height(16.dp))
        Text(
            "Bank verified: No • Owner allowlist enforced server-side",
            style = MaterialTheme.typography.bodyMedium,
            color = c.textMuted,
            textAlign = TextAlign.Center
        )
    }
}

@Composable
fun FirstRunSetupScreen(
    state: OwnerUiState,
    onConfirm: (String, String) -> Unit,
    onSignOut: () -> Unit
) {
    val c = LocalPaynexColors.current
    var upiId by remember(state.profile.upiId) { mutableStateOf(state.profile.upiId) }
    var payeeName by remember(state.profile.payeeName) { mutableStateOf(state.profile.payeeName) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(c.bgBrush)
            .systemBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            PaynexLogoImage(modifier = Modifier.size(44.dp).clip(PaynexTokens.RadiusButton))
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text("Confirm Personal UPI", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
                Text(state.ownerEmail, style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            }
            TextButton(onClick = onSignOut) { Text("Sign out", color = c.error) }
        }
        Spacer(Modifier.height(20.dp))

        if (!state.errorMessage.isNullOrBlank()) {
            Text(state.errorMessage, color = c.error, modifier = Modifier.padding(bottom = 12.dp))
        }

        PaynexSolidCard {
            Text("First-Run UPI Setup", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
            Spacer(Modifier.height(6.dp))
            Text(
                "Collection is enabled only after you confirm your personal UPI ID and payee name.",
                style = MaterialTheme.typography.bodyMedium,
                color = c.textSecondary
            )
            Spacer(Modifier.height(16.dp))

            OutlinedTextField(
                value = upiId,
                onValueChange = { upiId = it },
                label = { Text("Collection UPI ID") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                value = payeeName,
                onValueChange = { payeeName = it },
                label = { Text("Payee Name (exact)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(16.dp))

            Surface(
                shape = PaynexTokens.RadiusButton,
                color = c.pending.copy(alpha = 0.12f),
                border = BorderStroke(1.dp, c.pending.copy(alpha = 0.35f))
            ) {
                Text(
                    "Bank verified: No • Money goes payer → your personal UPI directly. PAYNEX never holds money.",
                    color = c.pending,
                    fontSize = 12.sp,
                    modifier = Modifier.padding(12.dp)
                )
            }
            Spacer(Modifier.height(20.dp))

            PaynexPrimaryButton(
                text = "Confirm & Enable Collection",
                onClick = { onConfirm(upiId, payeeName) },
                loading = state.loading
            )
        }
    }
}
