package com.paynex.owner.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.R

/**
 * PAYNEX ONE design tokens — Glassmorphism + Liquid Glass (plan §2.2).
 * Palette is locked: navy / cyan / blue / lime only (no violet, no gold).
 * Amber/coral exist purely as semantic status colours.
 * All pre-existing token names and values are preserved; new tokens are additive.
 */
object PaynexTokens {
    // Dark-first locked palette
    val BgDark = Color(0xFF04101E)
    val BgGradientEndDark = Color(0xFF0A2A44)
    val SurfaceDark = Color(0xFF071A2E)
    val GlassWhiteDark = Color(0x1CFFFFFF) // 11% white (plan glass tier fill)
    val GlassBorderCyan = Color(0x2E00CFFF) // 18% cyan

    val Cyan = Color(0xFF00CFFF)
    val Blue = Color(0xFF1597E5)
    val Lime = Color(0xFFA6E22E)
    val LimeSoft = Color(0xFFB9F477)

    // Liquid-glass accent stops (auth HTML §2.1 + aurora orbs §2.2)
    val CyanBright = Color(0xFF19D3FF)
    val CyanSoft = Color(0xFF7FE8FF)
    val LimeBright = Color(0xFFB6F27A)
    val AuroraBlue = Color(0xFF2A6DF0)
    val OnAccent = Color(0xFF032038)
    val NavyGlassDeep = Color(0xFF081E34) // rgba(8,30,52,*) glass depth stop

    val TextPrimaryDark = Color(0xFFFFFFFF)
    val TextSecondaryDark = Color(0xFFB8CCDD)
    val TextMutedDark = Color(0xFF7E97AB)

    val OrangeAccent = Color(0xFFFF8A00)
    val PendingAmber = Color(0xFFF5B544)
    val ObservedCyan = Color(0xFF00CFFF)
    val ConfirmedLime = Color(0xFFA6E22E)
    val ErrorCoral = Color(0xFFFF6B6B)

    // Light palette
    val BgLight = Color(0xFFF4F9FC)
    val SurfaceLight = Color(0xFFFFFFFF)
    val PrimaryLight = Color(0xFF0077B6)
    val CyanLight = Color(0xFF0096C7)
    val LimeTextLight = Color(0xFF5A8F00)
    val TextPrimaryLight = Color(0xFF071A2E)
    val TextSecondaryLight = Color(0xFF3D5A73)

    // Radii
    val RadiusButton = RoundedCornerShape(16.dp)
    val RadiusCard = RoundedCornerShape(20.dp)
    val RadiusHero = RoundedCornerShape(24.dp)
    val RadiusPill = RoundedCornerShape(999.dp)
    val RadiusChip = RoundedCornerShape(14.dp)
    val RadiusHeader = RoundedCornerShape(24.dp)
    val RadiusNav = RoundedCornerShape(34.dp)

    // 135deg brand gradient (#00CFFF -> #1597E5 -> #A6E22E)
    val BrandGradient = Brush.linearGradient(
        colors = listOf(Cyan, Blue, Lime),
        start = Offset.Zero,
        end = Offset(900f, 900f)
    )

    // Horizontal brand sweep for primary buttons / Collect orb
    val BrandGradientHorizontal = Brush.horizontalGradient(
        colors = listOf(CyanBright, Blue, Lime)
    )

    val DarkBgGradient = Brush.verticalGradient(
        colors = listOf(BgDark, BgGradientEndDark)
    )

    val LightBgGradient = Brush.verticalGradient(
        colors = listOf(BgLight, Color(0xFFE7F3FA))
    )

    // ---- Liquid glass fills: translucent diagonal gradient, never flat opaque ----
    // Dark card: white .11 -> white .04 @40% -> deep navy .45 (plan §2.1/§2.2)
    val GlassCardBrushDark = Brush.linearGradient(
        0f to Color.White.copy(alpha = 0.11f),
        0.4f to Color.White.copy(alpha = 0.04f),
        1f to NavyGlassDeep.copy(alpha = 0.45f),
        start = Offset.Zero,
        end = Offset(700f, 700f)
    )

    // Dark hero: cyan sheen -> glass -> lime breath over navy depth
    val GlassHeroBrushDark = Brush.linearGradient(
        0f to Cyan.copy(alpha = 0.20f),
        0.45f to Color.White.copy(alpha = 0.05f),
        0.75f to NavyGlassDeep.copy(alpha = 0.40f),
        1f to Lime.copy(alpha = 0.13f),
        start = Offset.Zero,
        end = Offset(900f, 700f)
    )

    val GlassCardBrushLight = Brush.linearGradient(
        0f to Color.White.copy(alpha = 0.88f),
        0.45f to Color.White.copy(alpha = 0.62f),
        1f to CyanLight.copy(alpha = 0.10f),
        start = Offset.Zero,
        end = Offset(700f, 700f)
    )

    val GlassHeroBrushLight = Brush.linearGradient(
        0f to Color.White.copy(alpha = 0.94f),
        0.5f to CyanLight.copy(alpha = 0.13f),
        1f to Lime.copy(alpha = 0.14f),
        start = Offset.Zero,
        end = Offset(900f, 700f)
    )

    // ---- Specular gradient border: bright top edge fading to cyan at the base ----
    val SpecularBorderDark = Brush.verticalGradient(
        0f to Color.White.copy(alpha = 0.35f),
        0.5f to Color.White.copy(alpha = 0.10f),
        1f to Cyan.copy(alpha = 0.08f)
    )

    val SpecularBorderLight = Brush.verticalGradient(
        0f to Color.White.copy(alpha = 0.95f),
        0.5f to CyanLight.copy(alpha = 0.18f),
        1f to CyanLight.copy(alpha = 0.28f)
    )
}

data class PaynexExtendedColors(
    val isDark: Boolean,
    val bg: Color,
    val surface: Color,
    val glassFill: Color,
    val glassBorder: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val accentCyan: Color,
    val accentLime: Color,
    val limeText: Color,
    val pending: Color,
    val observed: Color,
    val confirmed: Color,
    val error: Color,
    val orangeAccent: Color,
    val bgBrush: Brush,
    // Additive liquid-glass fields (defaulted so existing constructor calls keep compiling)
    val glassBrush: Brush = PaynexTokens.GlassCardBrushDark,
    val glassHeroBrush: Brush = PaynexTokens.GlassHeroBrushDark,
    val specularBrush: Brush = PaynexTokens.SpecularBorderDark,
    val glassHighlight: Color = Color.White.copy(alpha = 0.55f),
    val glassGlow: Color = PaynexTokens.Cyan.copy(alpha = 0.22f)
)

val LocalPaynexColors = staticCompositionLocalOf {
    PaynexExtendedColors(
        isDark = true,
        bg = PaynexTokens.BgDark,
        surface = PaynexTokens.SurfaceDark,
        glassFill = PaynexTokens.GlassWhiteDark,
        glassBorder = PaynexTokens.GlassBorderCyan,
        textPrimary = PaynexTokens.TextPrimaryDark,
        textSecondary = PaynexTokens.TextSecondaryDark,
        textMuted = PaynexTokens.TextMutedDark,
        accentCyan = PaynexTokens.Cyan,
        accentLime = PaynexTokens.Lime,
        limeText = PaynexTokens.LimeSoft,
        pending = PaynexTokens.PendingAmber,
        observed = PaynexTokens.ObservedCyan,
        confirmed = PaynexTokens.ConfirmedLime,
        error = PaynexTokens.ErrorCoral,
        orangeAccent = PaynexTokens.OrangeAccent,
        bgBrush = PaynexTokens.DarkBgGradient
    )
}

val ManropeFontFamily = FontFamily(
    Font(R.font.manrope, FontWeight.Normal),
    Font(R.font.manrope, FontWeight.SemiBold),
    Font(R.font.manrope, FontWeight.Bold),
    Font(R.font.manrope, FontWeight.ExtraBold)
)

val InterFontFamily = FontFamily(
    Font(R.font.inter, FontWeight.Normal),
    Font(R.font.inter, FontWeight.Medium),
    Font(R.font.inter, FontWeight.SemiBold),
    Font(R.font.inter, FontWeight.Bold)
)

val PaynexTypography = Typography(
    displaySmall = TextStyle(
        fontFamily = ManropeFontFamily,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 32.sp,
        lineHeight = 38.sp,
        fontFeatureSettings = "tnum"
    ),
    headlineMedium = TextStyle(
        fontFamily = ManropeFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 30.sp
    ),
    headlineSmall = TextStyle(
        fontFamily = ManropeFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        lineHeight = 26.sp
    ),
    titleLarge = TextStyle(
        fontFamily = ManropeFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 24.sp
    ),
    titleMedium = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 15.sp,
        lineHeight = 20.sp
    ),
    titleSmall = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 13.sp,
        lineHeight = 18.sp
    ),
    bodyLarge = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 15.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 13.sp,
        lineHeight = 18.sp
    ),
    bodySmall = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp
    ),
    labelLarge = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 14.sp,
        lineHeight = 18.sp
    ),
    labelMedium = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.sp,
        lineHeight = 16.sp
    ),
    labelSmall = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 11.sp,
        lineHeight = 14.sp
    )
)

val PaynexShapes = Shapes(
    extraSmall = RoundedCornerShape(10.dp),
    small = PaynexTokens.RadiusChip,
    medium = PaynexTokens.RadiusButton,
    large = PaynexTokens.RadiusCard,
    extraLarge = PaynexTokens.RadiusHero
)

@Composable
fun PaynexTheme(
    darkTheme: Boolean = true,
    amoled: Boolean = false,
    accentArgb: Long = 0xFF00CFFFL,
    glassIntensity: Float = 1.0f,
    content: @Composable () -> Unit
) {
    val accent = Color(accentArgb.toInt())
    val glassAlpha = (0.11f * glassIntensity).coerceIn(0.04f, 0.22f)
    val baseExtended = if (darkTheme) {
        PaynexExtendedColors(
            isDark = true,
            bg = PaynexTokens.BgDark,
            surface = PaynexTokens.SurfaceDark,
            glassFill = PaynexTokens.GlassWhiteDark,
            glassBorder = PaynexTokens.GlassBorderCyan,
            textPrimary = PaynexTokens.TextPrimaryDark,
            textSecondary = PaynexTokens.TextSecondaryDark,
            textMuted = PaynexTokens.TextMutedDark,
            accentCyan = PaynexTokens.Cyan,
            accentLime = PaynexTokens.Lime,
            limeText = PaynexTokens.LimeSoft,
            pending = PaynexTokens.PendingAmber,
            observed = PaynexTokens.ObservedCyan,
            confirmed = PaynexTokens.ConfirmedLime,
            error = PaynexTokens.ErrorCoral,
            orangeAccent = PaynexTokens.OrangeAccent,
            bgBrush = PaynexTokens.DarkBgGradient,
            glassBrush = PaynexTokens.GlassCardBrushDark,
            glassHeroBrush = PaynexTokens.GlassHeroBrushDark,
            specularBrush = PaynexTokens.SpecularBorderDark,
            glassHighlight = Color.White.copy(alpha = 0.55f),
            glassGlow = PaynexTokens.Cyan.copy(alpha = 0.22f)
        )
    } else {
        PaynexExtendedColors(
            isDark = false,
            bg = PaynexTokens.BgLight,
            surface = PaynexTokens.SurfaceLight,
            glassFill = Color.White.copy(alpha = 0.85f),
            glassBorder = PaynexTokens.CyanLight.copy(alpha = 0.25f),
            textPrimary = PaynexTokens.TextPrimaryLight,
            textSecondary = PaynexTokens.TextSecondaryLight,
            textMuted = PaynexTokens.TextSecondaryLight.copy(alpha = 0.7f),
            accentCyan = PaynexTokens.CyanLight,
            accentLime = PaynexTokens.LimeTextLight,
            limeText = PaynexTokens.LimeTextLight,
            pending = Color(0xFFB7791F),
            observed = PaynexTokens.PrimaryLight,
            confirmed = PaynexTokens.LimeTextLight,
            error = Color(0xFFD63031),
            orangeAccent = PaynexTokens.OrangeAccent,
            bgBrush = PaynexTokens.LightBgGradient,
            glassBrush = PaynexTokens.GlassCardBrushLight,
            glassHeroBrush = PaynexTokens.GlassHeroBrushLight,
            specularBrush = PaynexTokens.SpecularBorderLight,
            glassHighlight = Color.White.copy(alpha = 0.9f),
            glassGlow = PaynexTokens.CyanLight.copy(alpha = 0.16f)
        )
    }

    val extended = if (darkTheme) {
        baseExtended.copy(
            bg = if (amoled) Color.Black else baseExtended.bg,
            surface = if (amoled) Color(0xFF050505) else baseExtended.surface,
            glassFill = Color.White.copy(alpha = glassAlpha),
            glassBorder = accent.copy(alpha = (0.18f * glassIntensity).coerceIn(0.06f, 0.34f)),
            accentCyan = accent,
            observed = accent,
            bgBrush = if (amoled) Brush.verticalGradient(listOf(Color.Black, Color(0xFF020A14)))
                else baseExtended.bgBrush,
            glassGlow = accent.copy(alpha = (0.22f * glassIntensity).coerceIn(0.06f, 0.4f))
        )
    } else {
        baseExtended.copy(accentCyan = accent, observed = accent)
    }

    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = PaynexTokens.Cyan,
            onPrimary = PaynexTokens.BgDark,
            primaryContainer = PaynexTokens.SurfaceDark,
            onPrimaryContainer = PaynexTokens.CyanSoft,
            secondary = PaynexTokens.Lime,
            onSecondary = PaynexTokens.BgDark,
            tertiary = PaynexTokens.Blue,
            onTertiary = Color.White,
            background = PaynexTokens.BgDark,
            onBackground = PaynexTokens.TextPrimaryDark,
            surface = PaynexTokens.SurfaceDark,
            onSurface = PaynexTokens.TextPrimaryDark,
            surfaceVariant = PaynexTokens.NavyGlassDeep,
            onSurfaceVariant = PaynexTokens.TextSecondaryDark,
            surfaceContainer = PaynexTokens.SurfaceDark,
            surfaceContainerHigh = PaynexTokens.NavyGlassDeep,
            outline = PaynexTokens.GlassBorderCyan,
            outlineVariant = Color.White.copy(alpha = 0.12f),
            error = PaynexTokens.ErrorCoral
        )
    } else {
        lightColorScheme(
            primary = PaynexTokens.PrimaryLight,
            onPrimary = Color.White,
            primaryContainer = Color(0xFFD8F1FC),
            onPrimaryContainer = PaynexTokens.TextPrimaryLight,
            secondary = PaynexTokens.CyanLight,
            onSecondary = Color.White,
            tertiary = PaynexTokens.LimeTextLight,
            onTertiary = Color.White,
            background = PaynexTokens.BgLight,
            onBackground = PaynexTokens.TextPrimaryLight,
            surface = PaynexTokens.SurfaceLight,
            onSurface = PaynexTokens.TextPrimaryLight,
            surfaceVariant = Color(0xFFE7F3FA),
            onSurfaceVariant = PaynexTokens.TextSecondaryLight,
            surfaceContainer = Color.White,
            surfaceContainerHigh = Color(0xFFE7F3FA),
            outline = PaynexTokens.CyanLight.copy(alpha = 0.35f),
            outlineVariant = PaynexTokens.CyanLight.copy(alpha = 0.18f),
            error = Color(0xFFD63031)
        )
    }

    CompositionLocalProvider(LocalPaynexColors provides extended) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = PaynexTypography,
            shapes = PaynexShapes,
            content = content
        )
    }
}
