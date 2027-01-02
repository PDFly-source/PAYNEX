package com.paynex.owner.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.paynex.owner.OwnerCore
import com.paynex.owner.SuccessChime
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens
import kotlin.math.cos
import kotlin.math.sin
import kotlinx.coroutines.delay

/**
 * Premium payment-success celebration: Glassmorphism card over a
 * dimmed blur-style scrim, Liquid Glass check medallion with an
 * animated check draw, expanding glow rings, subtle confetti/sparkle,
 * exact amount + honest confirmation label, success chime + haptic.
 * Voice announcement stays with the existing VoiceTts path.
 *
 * Shown ONLY on a real pending/observed -> confirmed flip reported by
 * the server; [autoConfirmed] decides the exact label. Auto-dismisses
 * after ~6s or on Done. Never shown for a merely-observed payment.
 */
@Composable
fun PaymentSuccessOverlay(
    amountMinor: Long,
    autoConfirmed: Boolean,
    reference: String,
    onDismiss: () -> Unit
) {
    val c = LocalPaynexColors.current
    val haptic = LocalHapticFeedback.current

    val enter = remember { Animatable(0f) }
    val checkProgress = remember { Animatable(0f) }
    val confettiProgress = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        SuccessChime.play()
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        enter.animateTo(1f, spring(dampingRatio = 0.72f, stiffness = 320f))
    }
    LaunchedEffect(Unit) {
        delay(220)
        checkProgress.animateTo(1f, tween(620, easing = FastOutSlowInEasing))
        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
    }
    LaunchedEffect(Unit) {
        confettiProgress.animateTo(1f, tween(2_600, easing = LinearEasing))
    }
    LaunchedEffect(Unit) {
        delay(6_000)
        onDismiss()
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.55f))
                .padding(24.dp),
            contentAlignment = Alignment.Center
        ) {
            Surface(
                shape = PaynexTokens.RadiusHero,
                color = c.surface.copy(alpha = 0.92f),
                border = BorderStroke(1.dp, c.confirmed.copy(alpha = 0.55f)),
                shadowElevation = 24.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .graphicsLayer {
                        alpha = enter.value.coerceIn(0f, 1f)
                        val scale = 0.88f + 0.12f * enter.value
                        scaleX = scale
                        scaleY = scale
                        translationY = (1f - enter.value) * 36.dp.toPx()
                    }
            ) {
                Box {
                    // Aurora glass wash inside the card (brand cyan/violet/lime).
                    Box(
                        modifier = Modifier
                            .matchParentSize()
                            .background(
                                Brush.radialGradient(
                                    listOf(
                                        c.confirmed.copy(alpha = 0.20f),
                                        c.accentCyan.copy(alpha = 0.10f),
                                        Color.Transparent
                                    )
                                )
                            )
                    )
                    ConfettiLayer(progress = confettiProgress.value)
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier.padding(horizontal = 26.dp, vertical = 30.dp)
                    ) {
                        SuccessMedallion(checkProgress = checkProgress.value)
                        Spacer(Modifier.height(18.dp))
                        Text(
                            "Payment successful",
                            style = MaterialTheme.typography.titleLarge,
                            color = c.textPrimary,
                            fontWeight = FontWeight.ExtraBold,
                            textAlign = TextAlign.Center
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            OwnerCore.formatMinor(amountMinor),
                            fontSize = 40.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = c.confirmed,
                            textAlign = TextAlign.Center
                        )
                        Spacer(Modifier.height(12.dp))
                        Surface(
                            shape = PaynexTokens.RadiusPill,
                            color = c.confirmed.copy(alpha = 0.14f),
                            border = BorderStroke(1.dp, c.confirmed.copy(alpha = 0.55f))
                        ) {
                            Text(
                                OwnerCore.statusFullLabel("confirmed", autoConfirmed),
                                color = c.confirmed,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 7.dp)
                            )
                        }
                        Spacer(Modifier.height(12.dp))
                        Text(
                            "Bank verified: No" +
                                if (reference.isNotBlank()) " • $reference" else "",
                            fontSize = 12.sp,
                            color = c.textMuted,
                            textAlign = TextAlign.Center
                        )
                        Spacer(Modifier.height(22.dp))
                        PaynexPrimaryButton(text = "Done", onClick = onDismiss)
                    }
                }
            }
        }
    }
}

@Composable
private fun SuccessMedallion(checkProgress: Float) {
    val c = LocalPaynexColors.current
    val ringTransition = androidx.compose.animation.core.rememberInfiniteTransition(label = "successRings")
    val ringPhase by ringTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1_900, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "successRingPhase"
    )
    Box(modifier = Modifier.size(148.dp), contentAlignment = Alignment.Center) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val center = Offset(size.width / 2f, size.height / 2f)
            val baseRadius = size.minDimension / 2f
            // Three staggered expanding glow rings.
            for (i in 0..2) {
                val phase = (ringPhase + i / 3f) % 1f
                val radius = baseRadius * (0.52f + 0.48f * phase)
                val color = when (i) {
                    0 -> c.confirmed
                    1 -> c.accentCyan
                    else -> PaynexTokens.AuroraBlue
                }
                drawCircle(
                    color = color.copy(alpha = 0.55f * (1f - phase)),
                    radius = radius,
                    center = center,
                    style = Stroke(width = 2.5.dp.toPx())
                )
            }
            // Soft glow disc behind the medallion.
            drawCircle(
                brush = Brush.radialGradient(
                    listOf(c.confirmed.copy(alpha = 0.38f), Color.Transparent),
                    center = center,
                    radius = baseRadius * 0.72f
                ),
                radius = baseRadius * 0.72f,
                center = center
            )
        }
        // Liquid Glass medallion.
        Box(
            modifier = Modifier
                .size(96.dp)
                .clip(CircleShape)
                .background(
                    Brush.radialGradient(
                        listOf(
                            Color.White.copy(alpha = 0.34f),
                            c.confirmed.copy(alpha = 0.18f),
                            c.accentCyan.copy(alpha = 0.14f)
                        )
                    )
                )
                .border(1.dp, Color.White.copy(alpha = 0.45f), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Canvas(modifier = Modifier.size(58.dp)) {
                val w = size.width
                val h = size.height
                // Faint full circle, then the check drawn by progress.
                drawCircle(
                    color = c.confirmed.copy(alpha = 0.35f),
                    radius = w * 0.46f,
                    style = Stroke(width = 3.dp.toPx())
                )
                val p1 = Offset(w * 0.30f, h * 0.52f)
                val p2 = Offset(w * 0.45f, h * 0.67f)
                val p3 = Offset(w * 0.72f, h * 0.36f)
                val seg1 = 0.42f // share of progress for the short stroke
                val path = Path().apply {
                    moveTo(p1.x, p1.y)
                    if (checkProgress <= seg1) {
                        val t = (checkProgress / seg1).coerceIn(0f, 1f)
                        lineTo(p1.x + (p2.x - p1.x) * t, p1.y + (p2.y - p1.y) * t)
                    } else {
                        lineTo(p2.x, p2.y)
                        val t = ((checkProgress - seg1) / (1f - seg1)).coerceIn(0f, 1f)
                        lineTo(p2.x + (p3.x - p2.x) * t, p2.y + (p3.y - p2.y) * t)
                    }
                }
                if (checkProgress > 0f) {
                    drawPath(
                        path = path,
                        color = c.confirmed,
                        style = Stroke(
                            width = 6.dp.toPx(),
                            cap = StrokeCap.Round,
                            join = StrokeJoin.Round
                        )
                    )
                }
            }
        }
    }
}

/** Deterministic subtle confetti/sparkle burst (no randomness per frame). */
@Composable
private fun ConfettiLayer(progress: Float) {
    val colors = listOf(
        PaynexTokens.Lime, PaynexTokens.Cyan, PaynexTokens.AuroraBlue,
        PaynexTokens.PendingAmber, PaynexTokens.CyanSoft
    )
    Canvas(modifier = Modifier.fillMaxSize()) {
        if (progress <= 0f) return@Canvas
        val count = 44
        for (i in 0 until count) {
            // Golden-angle spread from top-centre, gravity fall + sway.
            val seed = i * 137.508f
            val startX = size.width * (0.08f + 0.84f * ((seed % 100f) / 100f))
            val drift = ((i % 7) - 3) * 14.dp.toPx()
            val fall = size.height * 1.05f * progress
            val sway = sin((progress * 6f + i).toDouble()).toFloat() * 10.dp.toPx()
            val x = startX + drift * progress + sway
            val y = -16.dp.toPx() + fall * (0.75f + (i % 5) * 0.08f)
            val alpha = (1f - progress).coerceIn(0f, 1f) * 0.9f
            val color = colors[i % colors.size].copy(alpha = alpha)
            if (i % 3 == 0) {
                drawCircle(color = color, radius = 3.2.dp.toPx(), center = Offset(x, y))
            } else {
                val angle = (progress * 540f + seed) * (Math.PI / 180.0)
                val len = 7.dp.toPx()
                drawLine(
                    color = color,
                    start = Offset(x, y),
                    end = Offset(
                        x + (cos(angle) * len).toFloat(),
                        y + (sin(angle) * len).toFloat()
                    ),
                    strokeWidth = 3.4.dp.toPx(),
                    cap = StrokeCap.Round
                )
            }
        }
    }
}
