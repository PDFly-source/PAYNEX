package com.paynex.owner.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.RadioButtonUnchecked
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexPrimaryButton
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens

@Composable
fun OrdersScreen(
    state: OwnerUiState,
    onFilterChange: (String) -> Unit,
    onSelectOrder: (OrderUi?) -> Unit,
    onConfirmOrder: (orderId: String, attested: Boolean, utr: String) -> Unit,
    onRejectOrder: (orderId: String, reason: String) -> Unit
) {
    val c = LocalPaynexColors.current
    val selected = state.selectedOrder

    if (selected != null) {
        OrderDetailView(
            order = selected,
            loading = state.loading,
            onBack = { onSelectOrder(null) },
            onConfirm = { attested, utr -> onConfirmOrder(selected.id, attested, utr) },
            onReject = { reason -> onRejectOrder(selected.id, reason) }
        )
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            listOf(
                "all" to "All",
                "pending" to "Pending",
                "observed_paid" to "Observed",
                "confirmed" to "Confirmed",
                "rejected" to "Rejected"
            ).forEach { (key, label) ->
                FilterChip(
                    selected = state.orderFilter == key,
                    onClick = { onFilterChange(key) },
                    label = { Text(label) }
                )
            }
        }

        if (state.orders.isEmpty()) {
            PaynexSolidCard {
                Text("No orders in this view", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                Spacer(Modifier.height(4.dp))
                Text("Create a tracked order from the Collect tab.", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            }
        } else {
            state.orders.forEach { order ->
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(PaynexTokens.RadiusCard)
                        .clickable { onSelectOrder(order) },
                    shape = PaynexTokens.RadiusCard,
                    color = c.surface,
                    border = BorderStroke(1.dp, c.glassBorder)
                ) {
                    Row(
                        modifier = Modifier.padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(order.reference, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Spacer(Modifier.height(2.dp))
                            Text(
                                order.note.ifBlank { "Personal UPI" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = c.textSecondary
                            )
                            Text(order.createdAt, fontSize = 11.sp, color = c.textMuted)
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                OwnerCore.formatMinor(order.payableAmountMinor),
                                style = MaterialTheme.typography.titleLarge,
                                color = c.textPrimary
                            )
                            Spacer(Modifier.height(4.dp))
                            StatusPill(order.status)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderDetailView(
    order: OrderUi,
    loading: Boolean,
    onBack: () -> Unit,
    onConfirm: (Boolean, String) -> Unit,
    onReject: (String) -> Unit
) {
    val c = LocalPaynexColors.current
    var attested by remember { mutableStateOf(false) }
    var utrInput by remember { mutableStateOf("") }
    var rejectReason by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back", tint = c.textPrimary)
            }
            Text("Order Detail", style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
        }

        PaynexSolidCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(order.reference, style = MaterialTheme.typography.titleMedium, color = c.textSecondary)
                StatusPill(order.status)
            }
            Spacer(Modifier.height(8.dp))
            Text(
                OwnerCore.formatMinor(order.payableAmountMinor),
                style = MaterialTheme.typography.displaySmall,
                color = c.textPrimary
            )
            if (order.note.isNotBlank()) {
                Text("Note: ${order.note}", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
            }
            if (order.utrMasked.isNotBlank()) {
                Text("Claimed UTR: ${order.utrMasked}", style = MaterialTheme.typography.bodyMedium, color = c.accentCyan)
            }
            Spacer(Modifier.height(8.dp))
            Text("Bank verified: No", fontSize = 12.sp, color = c.pending, fontWeight = FontWeight.SemiBold)
        }

        // Status Timeline
        PaynexSolidCard {
            Text("Status Timeline", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Spacer(Modifier.height(10.dp))
            TimelineStep("Order created (Pending)", order.createdAt.ifBlank { "Created" }, true)
            TimelineStep("Observed paid", order.observedAt.ifBlank { "Awaiting observation or owner check" }, order.observedAt.isNotBlank() || order.status == "confirmed")
            TimelineStep(
                if (order.status == "rejected") "Rejected by owner" else "Confirmed by owner",
                when (order.status) {
                    "confirmed" -> order.confirmedAt.ifBlank { "Confirmed" }
                    "rejected" -> order.rejectionReason.ifBlank { "Rejected" }
                    else -> "Requires owner attestation"
                },
                order.status == "confirmed" || order.status == "rejected"
            )
        }

        if (order.status == "pending" || order.status == "observed_paid") {
            PaynexSolidCard {
                Text("Owner Attestation", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = utrInput,
                    onValueChange = { utrInput = it },
                    label = { Text("UTR / Reference (optional)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(PaynexTokens.RadiusButton)
                        .clickable { attested = !attested }
                        .padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Checkbox(checked = attested, onCheckedChange = { attested = it })
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "I checked my bank/UPI app and confirm I received this exact amount (Confirmed by owner, Bank verified: No).",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textPrimary
                    )
                }
                Spacer(Modifier.height(12.dp))
                PaynexPrimaryButton(
                    text = "Confirm by owner",
                    onClick = { onConfirm(attested, utrInput) },
                    enabled = attested,
                    loading = loading
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = rejectReason,
                    onValueChange = { rejectReason = it },
                    label = { Text("Rejection reason (if rejecting)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = { onReject(rejectReason) },
                    enabled = !loading,
                    shape = PaynexTokens.RadiusButton,
                    modifier = Modifier.fillMaxWidth().height(48.dp)
                ) {
                    Text("Reject Order", color = c.error, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun TimelineStep(title: String, detail: String, done: Boolean) {
    val c = LocalPaynexColors.current
    Row(
        modifier = Modifier.padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(
            imageVector = if (done) Icons.Rounded.CheckCircle else Icons.Rounded.RadioButtonUnchecked,
            contentDescription = null,
            tint = if (done) c.confirmed else c.textMuted,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(12.dp))
        Column {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = if (done) c.textPrimary else c.textMuted)
            Text(detail, fontSize = 12.sp, color = c.textMuted)
        }
    }
}
