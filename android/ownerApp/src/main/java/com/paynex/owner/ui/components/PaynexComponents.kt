package com.paynex.owner.ui.components

import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import android.os.Build
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AccountBalanceWallet
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.QrCode2
import androidx.compose.material.icons.rounded.ReceiptLong
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.BlurredEdgeTreatment
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.paynex.owner.R
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens

enum class OwnerTab(val label: String, val icon: ImageVector) {
    Home("Home", Icons.Rounded.Home),
    Orders("Orders", Icons.Rounded.ReceiptLong),
    Collect("Collect", Icons.Rounded.QrCode2),
    Money("Money", Icons.Rounded.AccountBalanceWallet),
    More("More", Icons.Rounded.Tune)
}

/**
 * Real backdrop blur needs API 31+ (RenderEffect). Below that this is a no-op and
 * the translucent gradient glass underneath carries the effect on its own —
 * never a crash, never an opaque fallback.
 */
private fun Modifier.liquidBlur(radius: Dp): Modifier =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        this.blur(radius, BlurredEdgeTreatment.Unbounded)
    } else {
        this
    }

/**
 * AuroraBackground — navy vertical gradient with slowly drifting cyan / blue /
 * lime radial orbs (plan §2.2, positions echo the §2.1 auth orbs). The radial
 * gradients are inherently soft-edged, so no full-screen blur layer is needed
 * (keeps scrolling over it cheap on mid-range phones).
 *
 * Use either as a wrapping container:
 *   AuroraBackground { content() }
 * or as a background layer inside a Box:
 *   Box { AuroraBackground(); content() }
 */
@Composable
fun AuroraBackground(
    modifier: Modifier = Modifier,
    content: @Composable BoxScope.() -> Unit = {}
) {
    val c = LocalPaynexColors.current
    val transition = rememberInfiniteTransition(label = "aurora")
    // ~24s slow drift, two phases so orbs never move in lock-step
    val driftA by transition.animateFloat(
        initialValue = -1f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 24_000, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "auroraDriftA"
    )
    val driftB by transition.animateFloat(
        initialValue = 1f,
        targetValue = -1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 31_000, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "auroraDriftB"
    )
    val strength = if (c.isDark) 1f else 0.38f

    Box(modifier = Modifier.fillMaxSize().then(modifier)) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            drawRect(brush = c.bgBrush)

            fun orb(
                color: Color,
                centerX: Float,
                centerY: Float,
                radiusFraction: Float,
                alpha: Float,
                driftX: Float,
                driftY: Float
            ) {
                val center = Offset(
                    x = size.width * centerX + driftX * size.width * 0.045f,
                    y = size.height * centerY + driftY * size.height * 0.03f
                )
                val radius = size.maxDimension * radiusFraction
                drawCircle(
                    brush = Brush.radialGradient(
                        0f to color.copy(alpha = alpha * strength),
                        0.55f to color.copy(alpha = alpha * 0.38f * strength),
                        1f to Color.Transparent,
                        center = center,
                        radius = radius
                    ),
                    radius = radius,
                    center = center
                )
            }

            // HTML body: radial #0d6e85 at 5%/20%, #3b6a3a at 100%/55%,
            // #173f7a at 10%/90%, base #07192e (bgBrush). Gentle drift only.
            orb(Color(0xFF0D6E85), 0.05f, 0.20f, 0.42f, 0.85f, driftA, driftB)
            orb(Color(0xFF3B6A3A), 1.00f, 0.55f, 0.40f, 0.75f, driftB, driftA)
            orb(Color(0xFF173F7A), 0.10f, 0.90f, 0.44f, 0.85f, driftA, driftA)

            if (c.isDark) {
                // Bottom vignette so glass cards and the nav pill keep contrast
                drawRect(
                    brush = Brush.verticalGradient(
                        0f to Color.Transparent,
                        1f to PaynexTokens.BgDark.copy(alpha = 0.38f),
                        startY = size.height * 0.55f,
                        endY = size.height
                    )
                )
            }
        }
        content()
    }
}

@Composable
fun PaynexLogoImage(modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(id = R.drawable.paynex_logo),
        contentDescription = "PAYNEX",
        contentScale = ContentScale.Fit,
        modifier = modifier
    )
}

/**
 * Primary CTA: brand gradient sweep, specular edge, cyan glow shadow,
 * press scale 0.97 (spring), loading spinner + label. Disabled = honest
 * muted glass, not a faded-but-tappable gradient.
 */
@Composable
fun PaynexPrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false
) {
    val c = LocalPaynexColors.current
    val interactionSource = remember { MutableInteractionSource() }
    val pressed by interactionSource.collectIsPressedAsState()
    val active = enabled && !loading
    val scale by animateFloatAsState(
        targetValue = if (pressed && active) 0.97f else 1f,
        animationSpec = spring(dampingRatio = 0.85f, stiffness = 420f),
        label = "primaryButtonScale"
    )

    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(56.dp)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .shadow(
                elevation = if (active) 14.dp else 0.dp,
                shape = PaynexTokens.RadiusButton,
                ambientColor = PaynexTokens.Cyan.copy(alpha = 0.25f),
                spotColor = PaynexTokens.Cyan.copy(alpha = 0.45f)
            )
            .clip(PaynexTokens.RadiusButton)
            .then(
                if (active) {
                    Modifier.background(PaynexTokens.BrandGradientHorizontal)
                } else {
                    Modifier.background(
                        if (c.isDark) Color.White.copy(alpha = 0.08f)
                        else PaynexTokens.TextPrimaryLight.copy(alpha = 0.08f)
                    )
                }
            )
            .border(
                width = 1.dp,
                brush = if (active) {
                    Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = 0.55f),
                            Color.White.copy(alpha = 0.12f)
                        )
                    )
                } else {
                    Brush.verticalGradient(
                        listOf(c.glassBorder, c.glassBorder.copy(alpha = 0.4f))
                    )
                },
                shape = PaynexTokens.RadiusButton
            )
            .clickable(
                interactionSource = interactionSource,
                indication = ripple(color = Color.White),
                enabled = active,
                role = Role.Button,
                onClick = onClick
            ),
        contentAlignment = Alignment.Center
    ) {
        // Top specular highlight line
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 1.dp)
                .fillMaxWidth(0.72f)
                .height(1.dp)
                .clip(PaynexTokens.RadiusPill)
                .background(
                    Brush.horizontalGradient(
                        listOf(
                            Color.Transparent,
                            Color.White.copy(alpha = if (active) 0.65f else 0.18f),
                            Color.Transparent
                        )
                    )
                )
        )
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
            modifier = Modifier.padding(horizontal = 16.dp)
        ) {
            if (loading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(20.dp),
                    color = if (enabled) PaynexTokens.OnAccent else c.textMuted,
                    strokeWidth = 2.5.dp
                )
                Spacer(Modifier.width(10.dp))
            }
            Text(
                text = text,
                color = if (enabled) PaynexTokens.OnAccent else c.textMuted,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 15.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

/**
 * Liquid glass surface: translucent diagonal gradient fill, specular gradient
 * border (bright top -> cyan base), inset top highlight + soft top sheen and
 * bottom cyan glow, coloured soft shadow. Hero tier is stronger with a
 * cyan-to-lime breath. Content is a Column with 20dp padding, same as before.
 */
@Composable
fun PaynexGlassSurface(
    modifier: Modifier = Modifier,
    shape: Shape = PaynexTokens.RadiusCard,
    hero: Boolean = false,
    content: @Composable ColumnScope.() -> Unit
) {
    val c = LocalPaynexColors.current
    Box(
        modifier = modifier
            .fillMaxWidth()
            .shadow(
                elevation = 10.dp, // HTML 0 10px 24px
                shape = shape,
                ambientColor = PaynexTokens.Cyan.copy(alpha = if (hero) 0.28f else 0.16f),
                spotColor = PaynexTokens.Cyan.copy(alpha = if (hero) 0.38f else 0.22f)
            )
            .clip(shape)
            .background(if (hero) c.glassHeroBrush else c.glassBrush)
            .border(width = 1.dp, brush = c.specularBrush, shape = shape)
    ) {
        // Top sheen falling into the glass
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .fillMaxWidth()
                .height(if (hero) 72.dp else 52.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(
                            Color.White.copy(alpha = if (c.isDark) 0.10f else 0.35f),
                            Color.Transparent
                        )
                    )
                )
        )
        // Bottom cyan glow rising from the base edge
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(44.dp)
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Transparent, c.glassGlow.copy(alpha = 0.55f))
                    )
                )
        )
        // Inset top highlight — the liquid-glass specular line
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 1.dp)
                .fillMaxWidth(0.78f)
                .height(1.dp)
                .clip(PaynexTokens.RadiusPill)
                .background(
                    Brush.horizontalGradient(
                        listOf(Color.Transparent, c.glassHighlight, Color.Transparent)
                    )
                )
        )
        Column(
            modifier = Modifier.padding(PaynexTokens.CardPadding), // HTML .g padding:14
            content = content
        )
    }
}

@Composable
fun PaynexSolidCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    PaynexGlassSurface(
        modifier = modifier,
        shape = PaynexTokens.RadiusCard,
        hero = false,
        content = content
    )
}

@Composable
fun PaynexHeroCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    PaynexGlassSurface(
        modifier = modifier,
        shape = PaynexTokens.RadiusHero,
        hero = true,
        content = content
    )
}

/**
 * Floating liquid-glass header: detached pill card with specular border,
 * logo in a glass tile, title/subtitle, optional trailing slot.
 */
@Composable
fun PaynexGlassHeader(
    title: String,
    subtitle: String? = null,
    trailing: (@Composable () -> Unit)? = null
) {
    val c = LocalPaynexColors.current
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 62.dp) // 42 logo + 10+10 padding
                .shadow(
                    elevation = 16.dp,
                    shape = PaynexTokens.RadiusHeader,
                    ambientColor = PaynexTokens.Cyan.copy(alpha = 0.18f),
                    spotColor = PaynexTokens.Cyan.copy(alpha = 0.28f)
                )
                .clip(PaynexTokens.RadiusHeader)
                .background(c.glassBrush)
                .border(1.dp, c.specularBrush, PaynexTokens.RadiusHeader)
                .padding(10.dp), // HTML header padding:10
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .size(42.dp)
                    .clip(RoundedCornerShape(12.dp)) // HTML logo 42 r12
                    .background(
                        Brush.linearGradient(
                            listOf(
                                Color.White.copy(alpha = if (c.isDark) 0.14f else 0.7f),
                                PaynexTokens.Cyan.copy(alpha = 0.12f)
                            )
                        )
                    )
                    .border(
                        1.dp,
                        Color.White.copy(alpha = if (c.isDark) 0.25f else 0.8f),
                        RoundedCornerShape(14.dp)
                    ),
                contentAlignment = Alignment.Center
            ) {
                PaynexLogoImage(
                    modifier = Modifier
                        .size(42.dp)
                        .clip(RoundedCornerShape(12.dp))
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleLarge,
                    color = c.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if (!subtitle.isNullOrBlank()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodyMedium,
                        color = c.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
            trailing?.invoke()
        }
        // Specular top line across the floating header
        Box(
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 1.dp)
                .fillMaxWidth(0.72f)
                .height(1.dp)
                .clip(PaynexTokens.RadiusPill)
                .background(
                    Brush.horizontalGradient(
                        listOf(Color.Transparent, c.glassHighlight, Color.Transparent)
                    )
                )
        )
    }
}

/**
 * Status pill with a live dot. Pending / observed_paid pulse (money is in
 * flight — attention), terminal states stay still. Labels unchanged.
 */
@Composable
fun StatusPill(status: String, autoConfirmed: Boolean = false) {
    val c = LocalPaynexColors.current
    val key = status.lowercase()
    // Short pill label (full honest label is in banner/detail + a11y
    // semantics below) so it can never truncate into a wrong claim.
    val label = com.paynex.owner.OwnerCore.statusPillLabel(status, autoConfirmed)
    val tint = when (key) {
        "confirmed" -> c.confirmed
        "observed_paid" -> c.observed
        "pending" -> c.pending
        "rejected" -> c.error
        "expired", "cancelled" -> c.textMuted
        else -> c.textSecondary
    }
    val pulsing = key == "pending" || key == "observed_paid"
    val dotAlpha: Float
    val dotScale: Float
    if (pulsing) {
        val transition = rememberInfiniteTransition(label = "statusDot")
        val pulse by transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 1_150),
                repeatMode = RepeatMode.Reverse
            ),
            label = "statusDotPulse"
        )
        dotAlpha = 0.45f + 0.55f * pulse
        dotScale = 0.82f + 0.33f * pulse
    } else {
        dotAlpha = 1f
        dotScale = 1f
    }

    Row(
        modifier = Modifier
            .semantics {
                contentDescription =
                    com.paynex.owner.OwnerCore.statusFullLabel(status, autoConfirmed)
            }
            .widthIn(max = 210.dp)
            .clip(PaynexTokens.RadiusPill)
            .background(
                Brush.horizontalGradient(
                    listOf(tint.copy(alpha = 0.20f), tint.copy(alpha = 0.08f))
                )
            )
            .border(
                1.dp,
                Brush.verticalGradient(
                    listOf(tint.copy(alpha = 0.60f), tint.copy(alpha = 0.28f))
                ),
                PaynexTokens.RadiusPill
            )
            .padding(horizontal = 10.dp, vertical = 5.dp), // HTML .pill
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .size(7.dp)
                .graphicsLayer {
                    scaleX = dotScale
                    scaleY = dotScale
                    alpha = dotAlpha
                }
                .clip(CircleShape)
                .background(tint)
        )
        Spacer(Modifier.width(6.dp))
        Text(
            text = label,
            color = tint,
            fontSize = 10.sp, // HTML .pill
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/**
 * QR inside a liquid-glass frame. The QR itself is ALWAYS pure black modules
 * on a solid white card with a white quiet zone — glass never touches the
 * scannable area (plan §2.2).
 */
@Composable
fun QrCodeCard(payload: String, modifier: Modifier = Modifier) {
    val c = LocalPaynexColors.current
    val bitmap = remember(payload) { generateQrBitmap(payload, 512) }
    Box(
        modifier = modifier
            .shadow(
                elevation = 18.dp,
                shape = PaynexTokens.RadiusHero,
                ambientColor = PaynexTokens.Cyan.copy(alpha = 0.22f),
                spotColor = PaynexTokens.Cyan.copy(alpha = 0.34f)
            )
            .clip(PaynexTokens.RadiusHero)
            .background(c.glassHeroBrush)
            .border(1.dp, c.specularBrush, PaynexTokens.RadiusHero)
            .padding(10.dp)
    ) {
        Box(
            modifier = Modifier
                .clip(PaynexTokens.RadiusCard)
                .background(Color.White)
                .padding(16.dp),
            contentAlignment = Alignment.Center
        ) {
            if (bitmap != null) {
                Image(
                    bitmap = bitmap.asImageBitmap(),
                    contentDescription = "UPI Payment QR Code",
                    modifier = Modifier.size(216.dp)
                )
            } else {
                Text("QR unavailable", color = Color.Black)
            }
        }
    }
}

fun generateQrBitmap(payload: String, sizePx: Int = 512): Bitmap? {
    return try {
        val hints = mapOf(EncodeHintType.MARGIN to 1)
        val matrix = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
        val bmp = Bitmap.createBitmap(matrix.width, matrix.height, Bitmap.Config.ARGB_8888)
        for (x in 0 until matrix.width) {
            for (y in 0 until matrix.height) {
                bmp.setPixel(x, y, if (matrix.get(x, y)) AndroidColor.BLACK else AndroidColor.WHITE)
            }
        }
        bmp
    } catch (_: Exception) {
        null
    }
}

/**
 * Floating liquid bottom navigation: detached glass pill, a sliding glass
 * indicator that springs between tabs, and a raised Collect orb with a
 * breathing cyan halo + pulse ring (stronger when Collect is selected).
 * Signature unchanged — no badge count is available here, so none is faked.
 */
@Composable
fun PaynexBottomBar(
    currentTab: OwnerTab,
    onSelect: (OwnerTab) -> Unit
) {
    val c = LocalPaynexColors.current
    val items = listOf(
        OwnerTab.Home, OwnerTab.Orders, OwnerTab.Collect, OwnerTab.Money, OwnerTab.More
    )
    val selectedIndex = items.indexOf(currentTab).coerceAtLeast(0)

    val haloTransition = rememberInfiniteTransition(label = "collectHalo")
    val haloPulse by haloTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1_900),
            repeatMode = RepeatMode.Reverse
        ),
        label = "collectHaloPulse"
    )

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 12.dp)
            .padding(top = 6.dp, bottom = 10.dp) // HTML nav bottom:10
            .height(76.dp)
    ) {
        val slotWidth = maxWidth / items.size
        val indicatorOffset by animateDpAsState(
            targetValue = slotWidth * selectedIndex + 7.dp,
            animationSpec = spring(dampingRatio = 0.85f, stiffness = 420f),
            label = "navIndicatorOffset"
        )

        // Glass pill + sliding indicator (clipped layer, orb lives above it)
        Box(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(60.dp) // HTML 48 + 6+6 pad
                .shadow(
                    elevation = 20.dp,
                    shape = PaynexTokens.RadiusNav,
                    ambientColor = PaynexTokens.Cyan.copy(alpha = 0.20f),
                    spotColor = PaynexTokens.Cyan.copy(alpha = 0.32f)
                )
                .clip(PaynexTokens.RadiusNav)
                .background(c.glassBrush)
                .border(1.dp, c.specularBrush, PaynexTokens.RadiusNav)
        ) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .offset(x = indicatorOffset)
                    .width(slotWidth - 14.dp)
                    .height(48.dp) // HTML nav button
                    .clip(PaynexTokens.RadiusPill)
                    .background(
                        Brush.horizontalGradient(
                            listOf(
                                PaynexTokens.Cyan.copy(alpha = if (c.isDark) 0.30f else 0.22f),
                                PaynexTokens.Lime.copy(alpha = if (c.isDark) 0.18f else 0.16f)
                            )
                        )
                    )
                    .border(
                        1.dp,
                        Brush.verticalGradient(
                            listOf(
                                Color.White.copy(alpha = if (c.isDark) 0.40f else 0.85f),
                                PaynexTokens.Cyan.copy(alpha = 0.18f)
                            )
                        ),
                        PaynexTokens.RadiusPill
                    )
            )
            // Specular top line across the pill
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 1.dp)
                    .fillMaxWidth(0.8f)
                    .height(1.dp)
                    .clip(PaynexTokens.RadiusPill)
                    .background(
                        Brush.horizontalGradient(
                            listOf(Color.Transparent, c.glassHighlight, Color.Transparent)
                        )
                    )
            )
        }

        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .height(60.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            items.forEach { tab ->
                val selected = tab == currentTab
                val tint by animateColorAsState(
                    targetValue = if (selected) c.accentCyan else c.textMuted,
                    animationSpec = tween(durationMillis = 220),
                    label = "navTint"
                )
                val interactionSource = remember(tab) { MutableInteractionSource() }
                val pressed by interactionSource.collectIsPressedAsState()
                val pressScale by animateFloatAsState(
                    targetValue = if (pressed) 0.94f else 1f,
                    animationSpec = spring(dampingRatio = 0.85f, stiffness = 420f),
                    label = "navPressScale"
                )

                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .defaultMinSize(minHeight = 48.dp)
                        .semantics {
                            this.selected = selected
                        }
                        .clickable(
                            interactionSource = interactionSource,
                            indication = null,
                            role = Role.Tab
                        ) { onSelect(tab) }
                ) {
                    if (tab == OwnerTab.Collect) {
                        val orbScale by animateFloatAsState(
                            targetValue = (if (selected) 1.07f else 1f) * pressScale,
                            animationSpec = spring(dampingRatio = 0.8f, stiffness = 380f),
                            label = "collectOrbScale"
                        )
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier.offset(y = (-14).dp)
                        ) {
                            // Breathing halo (real blur on API 31+, soft alpha below)
                            Box(
                                modifier = Modifier
                                    .size(64.dp)
                                    .graphicsLayer {
                                        val s = 0.92f + 0.16f * haloPulse
                                        scaleX = s
                                        scaleY = s
                                        alpha = (if (selected) 0.55f else 0.34f) *
                                            (0.7f + 0.3f * haloPulse)
                                    }
                                    .liquidBlur(16.dp)
                                    .clip(CircleShape)
                                    .background(PaynexTokens.Cyan.copy(alpha = 0.45f))
                            )
                            // Expanding pulse ring
                            Box(
                                modifier = Modifier
                                    .size(56.dp)
                                    .graphicsLayer {
                                        val s = 1f + 0.28f * haloPulse
                                        scaleX = s
                                        scaleY = s
                                        alpha = (1f - haloPulse) *
                                            if (selected) 0.55f else 0.32f
                                    }
                                    .border(
                                        1.5.dp,
                                        PaynexTokens.Cyan.copy(alpha = 0.7f),
                                        CircleShape
                                    )
                            )
                            // Raised gradient orb
                            Box(
                                modifier = Modifier
                                    .size(56.dp)
                                    .graphicsLayer {
                                        scaleX = orbScale
                                        scaleY = orbScale
                                    }
                                    .shadow(
                                        elevation = 16.dp,
                                        shape = CircleShape,
                                        ambientColor = PaynexTokens.Cyan.copy(alpha = 0.35f),
                                        spotColor = PaynexTokens.Cyan.copy(alpha = 0.55f)
                                    )
                                    .clip(CircleShape)
                                    .background(PaynexTokens.Cyan) // HTML .qr solid cyan + glow shadow
                                    .border(
                                        1.5.dp,
                                        Color.White.copy(alpha = 0.55f),
                                        CircleShape
                                    ),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = tab.icon,
                                    contentDescription = tab.label,
                                    tint = PaynexTokens.OnAccent,
                                    modifier = Modifier.size(27.dp)
                                )
                            }
                        }
                        Text(
                            text = tab.label,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) c.accentCyan else c.textSecondary,
                            modifier = Modifier.offset(y = (-8).dp)
                        )
                    } else {
                        val iconScale by animateFloatAsState(
                            targetValue = (if (selected) 1.14f else 1f) * pressScale,
                            animationSpec = spring(dampingRatio = 0.8f, stiffness = 380f),
                            label = "navIconScale"
                        )
                        Icon(
                            imageVector = tab.icon,
                            contentDescription = tab.label,
                            tint = tint,
                            modifier = Modifier
                                .size(22.dp)
                                .graphicsLayer {
                                    scaleX = iconScale
                                    scaleY = iconScale
                                }
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = tab.label,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = tint
                        )
                    }
                }
            }
        }
    }
}
