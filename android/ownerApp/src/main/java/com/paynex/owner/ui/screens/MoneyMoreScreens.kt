package com.paynex.owner.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens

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
        PaynexHeroCard {
            Text("Internal Ledger Net", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            Spacer(Modifier.height(4.dp))
            Text(
                OwnerCore.formatMinor(state.ledgerNetMinor),
                style = MaterialTheme.typography.displaySmall,
                color = c.confirmed
            )
            Spacer(Modifier.height(8.dp))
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

        PaynexSolidCard {
            Text("Ledger Entries (${state.ledgerEntries.size})", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Spacer(Modifier.height(12.dp))
            if (state.ledgerEntries.isEmpty()) {
                Text("No confirmed entries yet.", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            } else {
                state.ledgerEntries.forEachIndexed { idx, entry ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(entry.note.ifBlank { entry.orderId }, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Text("Confirmed by owner (${entry.attestedBy})", fontSize = 12.sp, color = c.textSecondary)
                            Text(entry.createdAt, fontSize = 11.sp, color = c.textMuted)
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

@Composable
fun MoreScreen(
    state: OwnerUiState,
    onToggleTheme: () -> Unit,
    onDisableLink: (String) -> Unit,
    onSignOut: () -> Unit
) {
    val c = LocalPaynexColors.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        PaynexSolidCard {
            Text("Owner Profile", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
            Spacer(Modifier.height(8.dp))
            Text("Email: ${state.ownerEmail}", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            Text("UPI ID: ${state.profile.upiId}", style = MaterialTheme.typography.bodyMedium, color = c.textPrimary)
            Text("Payee Name: ${state.profile.payeeName}", style = MaterialTheme.typography.bodyMedium, color = c.textPrimary)
            Text("Auth: ${state.authMethod}", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            Text("Server: ${state.baseUrl}", fontSize = 12.sp, color = c.textMuted)
            Spacer(Modifier.height(6.dp))
            Text("Bank verified: No • Personal UPI direct", fontSize = 12.sp, color = c.pending)
        }

        PaynexSolidCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text("Dark Theme", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                    Text("Owner Logo dark-first palette", fontSize = 12.sp, color = c.textMuted)
                }
                Switch(checked = state.darkTheme, onCheckedChange = { onToggleTheme() })
            }
        }

        PaynexSolidCard {
            Text("Payment Links (${state.paymentLinks.size})", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Spacer(Modifier.height(10.dp))
            if (state.paymentLinks.isEmpty()) {
                Text("No payment links created yet.", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            } else {
                state.paymentLinks.forEachIndexed { idx, link ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                "${OwnerCore.formatMinor(link.amountMinor)} • ${link.label.ifBlank { "Payment" }}",
                                style = MaterialTheme.typography.titleMedium,
                                color = c.textPrimary
                            )
                            Text("Uses ${link.uses}/${link.maxUses} • ${if (link.enabled) "Active" else "Disabled"}", fontSize = 12.sp, color = c.textMuted)
                        }
                        if (link.enabled) {
                            TextButton(onClick = { onDisableLink(link.id) }) {
                                Text("Disable", color = c.error)
                            }
                        }
                    }
                    if (idx < state.paymentLinks.lastIndex) HorizontalDivider(color = c.glassBorder)
                }
            }
        }

        Button(
            onClick = onSignOut,
            colors = ButtonDefaults.buttonColors(containerColor = c.error.copy(alpha = 0.16f), contentColor = c.error),
            shape = PaynexTokens.RadiusButton,
            modifier = Modifier.fillMaxWidth().height(52.dp)
        ) {
            Text("Sign Out & Revoke Session", fontWeight = FontWeight.Bold)
        }
    }
}
