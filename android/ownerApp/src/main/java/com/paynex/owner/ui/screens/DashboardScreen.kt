package com.paynex.owner.ui.screens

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
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OrderUi
import com.paynex.owner.OwnerCore
import com.paynex.owner.OwnerUiState
import com.paynex.owner.TimeseriesPoint
import com.paynex.owner.ui.components.PaynexHeroCard
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.components.StatusPill
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlinx.coroutines.delay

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
        StaggerIn(0) {
            PaynexHeroCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Eyebrow("Confirmed Today", c.confirmed)
                        Spacer(Modifier.height(6.dp))
                        CountUpAmount(
                            minor = d.confirmedTodayMinor,
                            style = MaterialTheme.typography.displaySmall,
                            color = c.confirmed
                        )
                        Text(
                            text = "${d.confirmedTodayCount} confirmed by owner",
                            style = MaterialTheme.typography.bodyMedium,
                            color = c.textMuted
                        )
                    }
                    Surface(
                        shape = CircleShape,
                        color = c.glassFill,
                        border = BorderStroke(1.dp, c.glassBorder)
                    ) {
                        IconButton(onClick = onRefresh) {
                            Icon(Icons.Rounded.Refresh, contentDescription = "Refresh", tint = c.accentCyan)
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
                HorizontalDivider(color = c.glassBorder)
                Spacer(Modifier.height(12.dp))
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Column {
                        Text("This Month", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                        CountUpAmount(
                            minor = d.confirmedMonthMinor,
                            style = MaterialTheme.typography.titleLarge,
                            color = c.textPrimary
                        )
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("Bank verified", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                        Spacer(Modifier.height(4.dp))
                        Surface(
                            shape = PaynexTokens.RadiusPill,
                            color = c.pending.copy(alpha = 0.14f),
                            border = BorderStroke(1.dp, c.pending.copy(alpha = 0.4f))
                        ) {
                            Text(
                                "No (Owner attested)",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = c.pending,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
                            )
                        }
                    }
                }
            }
        }

        // Pending + Observed-Review row (display only; no tap target is wired here)
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            StaggerIn(1, modifier = Modifier.weight(1f)) {
                PaynexSolidCard {
                    StatusDotLabel("Pending", c.pending, pulse = false)
                    Spacer(Modifier.height(6.dp))
                    CountUpAmount(d.pendingMinor, MaterialTheme.typography.titleLarge, c.textPrimary)
                    Text("${d.pendingCount} open", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
            StaggerIn(2, modifier = Modifier.weight(1f)) {
                PaynexSolidCard {
                    StatusDotLabel("Observed Review", c.observed, pulse = d.observedReviewCount > 0)
                    Spacer(Modifier.height(6.dp))
                    CountUpAmount(d.observedReviewMinor, MaterialTheme.typography.titleLarge, c.textPrimary)
                    Text("${d.observedReviewCount} to confirm", style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
                }
            }
        }

        // 7-day chart
        StaggerIn(3) {
            PaynexSolidCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("7-Day Confirmed Volume", style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                    Eyebrow("Owner attested", c.textMuted)
                }
                Spacer(Modifier.height(12.dp))
                CollectionBarChart(points = d.chartPoints)
            }
        }

        // Recent orders
        StaggerIn(4) {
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
                                .padding(vertical = 10.dp, horizontal = 4.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(c.glassFill)
                                    .border(1.dp, c.glassBorder, CircleShape),
                                contentAlignment = Alignment.Center
                            ) {
                                Text("₹", color = c.accentCyan, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                            }
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(order.reference, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
                                Text(
                                    order.note.ifBlank { order.customerName.ifBlank { "Personal UPI collection" } },
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = c.textMuted,
                                    maxLines = 1
                                )
                                val createdIst = OwnerCore.formatIst(order.createdAt)
                                if (createdIst.isNotBlank()) {
                                    Text(createdIst, fontSize = 11.sp, color = c.textMuted)
                                }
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
                            Icon(
                                Icons.Rounded.ChevronRight,
                                contentDescription = null,
                                tint = c.textMuted,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                        if (idx < d.recentOrders.lastIndex) HorizontalDivider(color = c.glassBorder)
                    }
                }
            }
        }

        // Honest data-age caption
        StaggerIn(5) {
            Text(
                text = if (d.computedAt.isNotBlank()) "Data as of ${OwnerCore.formatIst(d.computedAt)} • Internal ledger - not your bank balance"
                else "Internal ledger - not your bank balance",
                fontSize = 12.sp,
                color = c.textMuted
            )
        }
    }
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
private fun StatusDotLabel(label: String, color: Color, pulse: Boolean) {
    val alpha = if (pulse) {
        val transition = rememberInfiniteTransition(label = "observedPulse")
        val value by transition.animateFloat(
            initialValue = 0.35f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(tween(700), RepeatMode.Reverse),
            label = "observedDotAlpha"
        )
        value
    } else 1f
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .size(8.dp)
                .clip(CircleShape)
                .background(color.copy(alpha = alpha))
        )
        Spacer(Modifier.width(8.dp))
        Text(label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = color)
    }
}

@Composable
private fun CountUpAmount(minor: Long, style: TextStyle, color: Color) {
    val anim = remember { Animatable(0f) }
    LaunchedEffect(minor) {
        anim.animateTo(minor.toFloat(), tween(750, easing = FastOutSlowInEasing))
    }
    Text(
        text = OwnerCore.formatMinor(anim.value.toLong()),
        style = style,
        color = color,
        maxLines = 1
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
    val progress = remember { Animatable(0f) }
    LaunchedEffect(points) {
        progress.snapTo(0f)
        progress.animateTo(1f, tween(700, easing = FastOutSlowInEasing))
    }
    val trackColor = c.glassFill
    Canvas(modifier = Modifier.fillMaxWidth().height(110.dp)) {
        val count = points.size.coerceAtLeast(1)
        val slotW = size.width / count
        val barW = (slotW * 0.52f).coerceAtMost(36.dp.toPx())
        points.forEachIndexed { index, pt ->
            val x = index * slotW + (slotW - barW) / 2f
            // Glass track behind every bar
            drawRoundRect(
                color = trackColor,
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
    Spacer(Modifier.height(8.dp))
    Row(modifier = Modifier.fillMaxWidth()) {
        points.forEach { pt ->
            Text(
                text = pt.day.takeLast(5),
                fontSize = 10.sp,
                color = c.textMuted,
                textAlign = TextAlign.Center,
                modifier = Modifier.weight(1f)
            )
        }
    }
}
