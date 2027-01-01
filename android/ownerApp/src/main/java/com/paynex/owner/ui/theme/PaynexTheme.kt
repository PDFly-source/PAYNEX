package com.paynex.owner.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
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

object PaynexTokens {
    // Dark-first locked palette
    val BgDark = Color(0xFF04101E)
    val BgGradientEndDark = Color(0xFF0A2A44)
    val SurfaceDark = Color(0xFF071A2E)
    val GlassWhiteDark = Color(0x14FFFFFF) // 8% white
    val GlassBorderCyan = Color(0x2E00CFFF) // 18% cyan

    val Cyan = Color(0xFF00CFFF)
    val Blue = Color(0xFF1597E5)
    val Lime = Color(0xFFA6E22E)
    val LimeSoft = Color(0xFFB9F477)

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

    // 135deg brand gradient (#00CFFF -> #1597E5 -> #A6E22E)
    val BrandGradient = Brush.linearGradient(
        colors = listOf(Cyan, Blue, Lime),
        start = Offset.Zero,
        end = Offset(900f, 900f)
    )

    val DarkBgGradient = Brush.verticalGradient(
        colors = listOf(BgDark, BgGradientEndDark)
    )

    val LightBgGradient = Brush.verticalGradient(
        colors = listOf(BgLight, Color(0xFFE7F3FA))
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
    val bgBrush: Brush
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
    labelMedium = TextStyle(
        fontFamily = InterFontFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 12.sp,
        lineHeight = 16.sp
    )
)

@Composable
fun PaynexTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit
) {
    val extended = if (darkTheme) {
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
            bgBrush = PaynexTokens.LightBgGradient
        )
    }

    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = PaynexTokens.Cyan,
            onPrimary = PaynexTokens.BgDark,
            secondary = PaynexTokens.Lime,
            onSecondary = PaynexTokens.BgDark,
            background = PaynexTokens.BgDark,
            onBackground = PaynexTokens.TextPrimaryDark,
            surface = PaynexTokens.SurfaceDark,
            onSurface = PaynexTokens.TextPrimaryDark,
            error = PaynexTokens.ErrorCoral
        )
    } else {
        lightColorScheme(
            primary = PaynexTokens.PrimaryLight,
            onPrimary = Color.White,
            secondary = PaynexTokens.CyanLight,
            onSecondary = Color.White,
            background = PaynexTokens.BgLight,
            onBackground = PaynexTokens.TextPrimaryLight,
            surface = PaynexTokens.SurfaceLight,
            onSurface = PaynexTokens.TextPrimaryLight,
            error = Color(0xFFD63031)
        )
    }

    CompositionLocalProvider(LocalPaynexColors provides extended) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = PaynexTypography,
            content = content
        )
    }
}
