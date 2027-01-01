package com.paynex.owner.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.TimeseriesPoint
import com.paynex.owner.ui.components.*
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens

@Composable
fun DashboardScreen(
    state: OwnerUiState,
    onRefresh: () -> Unit,
    onOpenOrder: (OrderUi) -> Unit
) {
    val c = LocalPaynexColors.current
    val d = state.dashboard

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Hero confirmed card
        PaynexHeroCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Confirmed Today", style = MaterialTheme.typography.bodyMedium, color = c.textSecondary)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = OwnerCore.formatMinor(d.confirmedTodayMinor),
                        style = MaterialTheme.typography.displaySmall,
                        color = c.confirmed
                    )
                    Text(
                        text = "${d.confirmedTodayCount} confirmed by owner",
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textMuted
                    )
                }
                IconButton(onClick = onRefresh) {
                    Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = c.accentCyan)
                }
            }
            Spacer(Modifier.height(16.dp))
            HorizontalDivider(color = c.glassBorder)
            Spacer(Modifier.height(12.dp))
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Column {
                    Text("This Month", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                    Text(
                        OwnerCore.formatMinor(d.confirmedMonthMinor),
                        style = MaterialTheme.typography.titleLarge,
                        color = c.textPrimary
                    )
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("Bank verified", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                    Text("No (Owner attested)", style = MaterialTheme.typography.titleMedium, color = c.pending)
                }
            }
        }

        // Pending + Observed-Review row
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Surface(
                modifier = Modifier.weight(1f),
                shape = PaynexTokens.RadiusCard,
                color = c.surface
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("Pending", style = MaterialTheme.typography.bodyMedium, color = c.pending)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        OwnerCore.formatMinor(d.pendingMinor),
                        style = MaterialTheme.typography.titleLarge,
                        color = c.textPrimary
                    )
                    Text("${d.pendingCount} open", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
            Surface(
                modifier = Modifier.weight(1f),
                shape = PaynexTokens.RadiusCard,
                color = c.surface
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("Observed Review", style = MaterialTheme.typography.bodyMedium, color = c.observed)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        OwnerCore.formatMinor(d.observedReviewMinor),
                        style = MaterialTheme.typography.titleLarge,
                        color = c.textPrimary
                    )
                    Text("${d.observedReviewCount} to confirm", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
        }

        // 7-day chart
        PaynexSolidCard {
            Text("7-Day Confirmed Volume", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Spacer(Modifier.height(12.dp))
            CollectionBarChart(points = d.chartPoints)
        }

        // Recent orders
        PaynexSolidCard {
            Text("Recent Orders", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Spacer(Modifier.height(12.dp))
            if (d.recentOrders.isEmpty()) {
                Text("No orders yet. Tap Collect to create your first tracked order.", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
            } else {
                d.recentOrders.forEachIndexed { idx, order ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(PaynexTokens.RadiusButton)
                            .clickable { onOpenOrder(order) }
                            .padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(order.reference, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                            Text(
                                order.note.ifBlank { "Personal UPI collection" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = c.textMuted
                            )
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                OwnerCore.formatMinor(order.payableAmountMinor),
                                style = MaterialTheme.typography.titleMedium,
                                color = c.textPrimary
                            )
                            Spacer(Modifier.height(4.dp))
                            StatusPill(order.status)
                        }
                    }
                    if (idx < d.recentOrders.lastIndex) HorizontalDivider(color = c.glassBorder)
                }
            }
        }

        // Honest data-age caption
        Text(
            text = if (d.computedAt.isNotBlank()) "Data as of ${d.computedAt} • Internal ledger - not your bank balance"
            else "Internal ledger - not your bank balance",
            fontSize = 12.sp,
            color = c.textMuted
        )
    }
}

@Composable
private fun CollectionBarChart(points: List<TimeseriesPoint>) {
    val c = LocalPaynexColors.current
    val maxVal = (points.maxOfOrNull { it.totalMinor } ?: 100L).coerceAtLeast(100L)
    if (points.isEmpty()) {
        Box(modifier = Modifier.fillMaxWidth().height(96.dp), contentAlignment = Alignment.Center) {
            Text("No confirmed collections in the last 7 days", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
        }
        return
    }
    Canvas(modifier = Modifier.fillMaxWidth().height(110.dp)) {
        val count = points.size.coerceAtLeast(1)
        val slotW = size.width / count
        val barW = (slotW * 0.52f).coerceAtMost(36.dp.toPx())
        points.forEachIndexed { index, pt ->
            val ratio = (pt.totalMinor.toFloat() / maxVal.toFloat()).coerceIn(0.08f, 1f)
            val barH = size.height * ratio
            val x = index * slotW + (slotW - barW) / 2f
            val y = size.height - barH
            drawRoundRect(
                brush = PaynexTokens.BrandGradient,
                topLeft = Offset(x, y),
                size = Size(barW, barH),
                cornerRadius = CornerRadius(8.dp.toPx(), 8.dp.toPx())
            )
        }
    }
}
