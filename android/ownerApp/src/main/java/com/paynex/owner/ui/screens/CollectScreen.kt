package com.paynex.owner.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.QrCodeCard
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import java.util.UUID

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
    var activeIdemKey by remember { mutableStateOf(UUID.randomUUID().toString()) }

    val activeOrder = state.activeCollectOrder

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        if (activeOrder == null) {
            PaynexSolidCard {
                Text("Collect via Personal UPI", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
                Spacer(Modifier.height(4.dp))
                Text(
                    "Payee: ${state.profile.payeeName} (${state.profile.upiId})",
                    style = MaterialTheme.typography.bodyMedium,
                    color = c.textSecondary
                )
                Spacer(Modifier.height(16.dp))

                Text("Example Amounts", style = MaterialTheme.typography.labelMedium, color = c.textMuted)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("1" to "₹1", "5" to "₹5", "9" to "₹9").forEach { (amt, label) ->
                        FilterChip(
                            selected = amountInput == amt,
                            onClick = {
                                amountInput = amt
                                activeIdemKey = UUID.randomUUID().toString()
                            },
                            label = { Text(label, fontWeight = FontWeight.Bold) }
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))

                OutlinedTextField(
                    value = amountInput,
                    onValueChange = {
                        amountInput = it
                        activeIdemKey = UUID.randomUUID().toString()
                    },
                    label = { Text("Amount (INR)") },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(12.dp))

                OutlinedTextField(
                    value = noteInput,
                    onValueChange = { noteInput = it },
                    label = { Text("Note (optional)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(12.dp))

                Text("Order Expiry", style = MaterialTheme.typography.labelMedium, color = c.textMuted)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(15, 30, 60).forEach { mins ->
                        FilterChip(
                            selected = expiryMinutes == mins,
                            onClick = { expiryMinutes = mins },
                            label = { Text("${mins}m") }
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
                    modifier = Modifier.fillMaxWidth().height(52.dp)
                ) {
                    Text("Create Shareable Payment Link", fontWeight = FontWeight.Bold)
                }
            }

            if (!state.activeCollectLinkUrl.isNullOrBlank()) {
                PaynexSolidCard {
                    Text("Payment Link Ready", style = MaterialTheme.typography.titleMedium, color = c.confirmed)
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
                            modifier = Modifier.weight(1f).height(48.dp)
                        ) { Text("Share") }
                    }
                }
            }
        } else {
            // Active tracked order QR & UPI Intent screen
            PaynexSolidCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(activeOrder.reference, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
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
                Spacer(Modifier.height(16.dp))

                Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    QrCodeCard(payload = activeOrder.upiIntent)
                }
                Spacer(Modifier.height(16.dp))

                Text(
                    "Bank verified: No • Exact amount, zero paise offset. Order stays pending until confirmed by owner.",
                    fontSize = 12.sp,
                    color = c.pending
                )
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
                        onClick = { copyText(context, "UPI Intent", activeOrder.upiIntent) },
                        shape = PaynexTokens.RadiusButton,
                        modifier = Modifier.weight(1f).height(48.dp)
                    ) { Text("Copy Intent") }
                    OutlinedButton(
                        onClick = { shareText(context, activeOrder.upiIntent) },
                        shape = PaynexTokens.RadiusButton,
                        modifier = Modifier.weight(1f).height(48.dp)
                    ) { Text("Share") }
                }
                Spacer(Modifier.height(10.dp))
                TextButton(
                    onClick = onClearActive,
                    modifier = Modifier.align(Alignment.CenterHorizontally).defaultMinSize(minHeight = 48.dp)
                ) {
                    Text("Create Another Order", color = c.accentCyan)
                }
            }
        }
    }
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
