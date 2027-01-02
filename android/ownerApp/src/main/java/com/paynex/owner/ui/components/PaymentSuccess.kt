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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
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
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlinx.coroutines.delay

/**
 * Premium payment-success celebration: Glassmorphism card over a
 * dimmed scrim, Liquid Glass check medallion with a glowing animated
 * check draw, five staggered gradient glow rings, confetti burst +
 * sparkles, amount count-up to the exact confirmed amount, shine
 * sweep, honest confirmation label, success chime + haptic pattern.
 * Colours come only from [LocalPaynexColors] (navy/cyan/lime/amber
 * token set) — no hardcoded off-token colour. Voice announcement stays with
 * the existing VoiceTts path.
 *
 * Shown ONLY on a real pending/observed -> confirmed flip reported by
 * the server; [autoConfirmed] decides the exact label. Auto-dismisses
 * after ~6.5s or on Done. Never shown for a merely-observed payment.
 */
@Composable
fun PaymentSuccessOverlay(
    amountMinor: Long,
    autoConfirmed: Boolean,
    reference: String,
    onDismiss: () -> Unit
) {
    val c = LocalPaynexColors.current
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current

    val enter = remember { Animatable(0f) }
    val checkProgress = remember { Animatable(0f) }
    val countProgress = remember { Animatable(0f) }
    val confettiProgress = remember { Animatable(0f) }
    val shineProgress = remember { Animatable(0f) }

    LaunchedEffect(Unit) {
        SuccessChime.play(context)
        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        enter.animateTo(1f, spring(dampingRatio = 0.68f, stiffness = 300f))
    }
    LaunchedEffect(Unit) {
        delay(200)
        checkProgress.animateTo(1f, tween(640, easing = FastOutSlowInEasing))
        // Haptic pattern: firm tick as the check lands, soft echo after.
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        delay(150)
        haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
        delay(170)
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
    }
    LaunchedEffect(Unit) {
        delay(260)
        countProgress.animateTo(1f, tween(1_150, easing = FastOutSlowInEasing))
    }
    LaunchedEffect(Unit) {
        confettiProgress.animateTo(1f, tween(3_000, easing = LinearEasing))
    }
    LaunchedEffect(Unit) {
        delay(520)
        shineProgress.animateTo(1f, tween(950, easing = FastOutSlowInEasing))
    }
    LaunchedEffect(Unit) {
        delay(6_500)
        onDismiss()
    }

    // Count-up lands on the exact minor amount; formatMinor renders it.
    val displayMinor = if (countProgress.value >= 1f) amountMinor
    else (amountMinor * countProgress.value).roundToLong()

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
                        val scale = 0.86f + 0.14f * enter.value
                        scaleX = scale
                        scaleY = scale
                        translationY = (1f - enter.value) * 40.dp.toPx()
                        rotationZ = (1f - enter.value) * -2f
                    }
            ) {
                Box {
                    // Glass wash inside the card (token cyan/lime only).
                    Box(
                        modifier = Modifier
                            .matchParentSize()
                            .background(
                                Brush.radialGradient(
                                    listOf(
                                        c.confirmed.copy(alpha = 0.20f),
                                        c.accentCyan.copy(alpha = 0.12f),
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
                        SuccessMedallion(
                            checkProgress = checkProgress.value,
                            enterProgress = enter.value
                        )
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
                            OwnerCore.formatMinor(displayMinor),
                            style = TextStyle(
                                fontSize = 40.sp,
                                fontWeight = FontWeight.ExtraBold,
                                fontFeatureSettings = "tnum" // tabular: no width jitter while counting
                            ),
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
                    // Subtle diagonal shine sweep across the glass, once.
                    if (shineProgress.value in 0.01f..0.99f) {
                        val sweepX = -360f + shineProgress.value * 1500f
                        Box(
                            modifier = Modifier
                                .matchParentSize()
                                .background(
                                    Brush.linearGradient(
                                        colors = listOf(
                                            Color.Transparent,
                                            Color.White.copy(alpha = 0.16f),
                                            Color.Transparent
                                        ),
                                        start = Offset(sweepX, 0f),
                                        end = Offset(sweepX + 280f, 720f)
                                    )
                                )
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SuccessMedallion(checkProgress: Float, enterProgress: Float) {
    val c = LocalPaynexColors.current
    val ringTransition = androidx.compose.animation.core.rememberInfiniteTransition(label = "successRings")
    val ringPhase by ringTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2_200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "successRingPhase"
    )
    Box(modifier = Modifier.size(156.dp), contentAlignment = Alignment.Center) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val center = Offset(size.width / 2f, size.height / 2f)
            val baseRadius = size.minDimension / 2f
            // Five staggered expanding rings, each a cyan→lime→amber
            // sweep gradient that fades as it grows.
            val ringBases = listOf(c.confirmed, c.accentCyan, c.pending, c.accentLime, c.observed)
            for (i in 0 until 5) {
                val phase = (ringPhase + i / 5f) % 1f
                val radius = baseRadius * (0.50f + 0.50f * phase)
                val fade = (1f - phase) * (1f - phase)
                val base = ringBases[i]
                drawCircle(
                    brush = Brush.sweepGradient(
                        colors = listOf(
                            base.copy(alpha = 0.70f * fade),
                            c.accentCyan.copy(alpha = 0.55f * fade),
                            c.confirmed.copy(alpha = 0.65f * fade),
                            base.copy(alpha = 0.70f * fade)
                        ),
                        center = center
                    ),
                    radius = radius,
                    center = center,
                    style = Stroke(width = (3.6f - 1.8f * phase).dp.toPx())
                )
            }
            // Soft glow disc behind the medallion.
            drawCircle(
                brush = Brush.radialGradient(
                    listOf(c.confirmed.copy(alpha = 0.42f), Color.Transparent),
                    center = center,
                    radius = baseRadius * 0.74f
                ),
                radius = baseRadius * 0.74f,
                center = center
            )
        }
        // Liquid Glass medallion, popping in with the card spring.
        Box(
            modifier = Modifier
                .size(100.dp)
                .graphicsLayer {
                    val pop = 0.82f + 0.18f * enterProgress.coerceIn(0f, 1.06f)
                    scaleX = pop
                    scaleY = pop
                }
                .clip(CircleShape)
                .background(
                    Brush.radialGradient(
                        listOf(
                            Color.White.copy(alpha = 0.36f),
                            c.confirmed.copy(alpha = 0.20f),
                            c.accentCyan.copy(alpha = 0.16f)
                        )
                    )
                )
                .border(1.dp, Color.White.copy(alpha = 0.48f), CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Canvas(modifier = Modifier.size(60.dp)) {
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
                    // Layered glow: wide halo, mid glow, core, white-hot centre.
                    drawPath(
                        path = path,
                        color = c.confirmed.copy(alpha = 0.20f),
                        style = Stroke(width = 15.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                    )
                    drawPath(
                        path = path,
                        color = c.confirmed.copy(alpha = 0.38f),
                        style = Stroke(width = 10.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                    )
                    drawPath(
                        path = path,
                        color = c.confirmed,
                        style = Stroke(width = 6.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                    )
                    drawPath(
                        path = path,
                        color = Color.White.copy(alpha = 0.85f),
                        style = Stroke(width = 2.4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
                    )
                }
            }
        }
    }
}

/**
 * Deterministic confetti burst + twinkling sparkles (no randomness
 * per frame). Pieces burst radially from behind the medallion, then
 * gravity pulls them down while they spin; sparkles pulse in place.
 */
@Composable
private fun ConfettiLayer(progress: Float) {
    val c = LocalPaynexColors.current
    val colors = listOf(c.accentLime, c.accentCyan, c.pending, c.confirmed, c.observed)
    Canvas(modifier = Modifier.fillMaxSize()) {
        if (progress <= 0f || progress >= 1f) return@Canvas
        val origin = Offset(size.width * 0.5f, size.height * 0.30f)
        val burstEase = 1f - (1f - progress) * (1f - progress) * (1f - progress)
        val fade = if (progress < 0.62f) 1f else ((1f - progress) / 0.38f).coerceIn(0f, 1f)

        val count = 76
        for (i in 0 until count) {
            val angle = i * 137.508 * (Math.PI / 180.0) // golden-angle spread
            val distance = size.width * (0.16f + (i % 9) * 0.052f)
            val sway = sin((progress * 7f + i * 1.7f).toDouble()).toFloat() * 9.dp.toPx()
            val x = origin.x + (cos(angle) * distance * burstEase).toFloat() + sway * progress
            val y = origin.y + (sin(angle) * distance * 0.66f * burstEase).toFloat() +
                size.height * 0.52f * progress * progress
            val color = colors[i % colors.size].copy(alpha = 0.92f * fade)
            val spin = (progress * 620f + i * 47f) * (Math.PI / 180.0)
            when (i % 4) {
                0 -> drawCircle(color = color, radius = 3.4.dp.toPx(), center = Offset(x, y))
                1 -> { // ribbon
                    val len = 8.dp.toPx()
                    drawLine(
                        color = color,
                        start = Offset(x, y),
                        end = Offset(
                            x + (cos(spin) * len).toFloat(),
                            y + (sin(spin) * len).toFloat()
                        ),
                        strokeWidth = 3.6.dp.toPx(),
                        cap = StrokeCap.Round
                    )
                }
                2 -> { // diamond
                    val r = 5.dp.toPx()
                    val path = Path().apply {
                        moveTo(x + (cos(spin) * r).toFloat(), y + (sin(spin) * r).toFloat())
                        lineTo(x + (cos(spin + 1.5708) * r * 0.55f).toFloat(), y + (sin(spin + 1.5708) * r * 0.55f).toFloat())
                        lineTo(x + (cos(spin + 3.1416) * r).toFloat(), y + (sin(spin + 3.1416) * r).toFloat())
                        lineTo(x + (cos(spin + 4.7124) * r * 0.55f).toFloat(), y + (sin(spin + 4.7124) * r * 0.55f).toFloat())
                        close()
                    }
                    drawPath(path = path, color = color)
                }
                else -> { // triangle
                    val r = 5.2.dp.toPx()
                    val path = Path().apply {
                        moveTo(x + (cos(spin) * r).toFloat(), y + (sin(spin) * r).toFloat())
                        lineTo(x + (cos(spin + 2.0944) * r).toFloat(), y + (sin(spin + 2.0944) * r).toFloat())
                        lineTo(x + (cos(spin + 4.1888) * r).toFloat(), y + (sin(spin + 4.1888) * r).toFloat())
                        close()
                    }
                    drawPath(path = path, color = color)
                }
            }
        }

        // Sparkles: four-point stars twinkling across the card.
        val sparkleColors = listOf(Color.White, c.accentCyan, c.accentLime, c.pending)
        for (i in 0 until 20) {
            val sx = size.width * (0.07f + 0.86f * ((i * 73 % 100) / 100f))
            val sy = size.height * (0.06f + 0.82f * ((i * 41 % 100) / 100f))
            val twinkle = 0.5f + 0.5f * sin((progress * 22f + i * 2.3f).toDouble()).toFloat()
            val alpha = twinkle * fade
            if (alpha <= 0.03f) continue
            val arm = (4f + 5f * twinkle).dp.toPx()
            val color = sparkleColors[i % sparkleColors.size].copy(alpha = alpha)
            drawLine(color, Offset(sx - arm, sy), Offset(sx + arm, sy), 2.dp.toPx(), StrokeCap.Round)
            drawLine(color, Offset(sx, sy - arm), Offset(sx, sy + arm), 2.dp.toPx(), StrokeCap.Round)
            drawCircle(color = color, radius = 1.8.dp.toPx(), center = Offset(sx, sy))
        }
    }
}
