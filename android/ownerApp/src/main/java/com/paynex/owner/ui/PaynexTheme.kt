package com.paynex.owner.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** PAYNEX premium palette carried over from dashboard/workspace.html. */
object PaynexColors {
    val Canvas = Color(0xFF080F20)
    val Panel = Color(0xFF111F35)
    val PanelDeep = Color(0xFF0E1B2F)
    val Lime = Color(0xFFB9F477)
    val Ink = Color(0xFFEAF1FF)
    val Muted = Color(0xFF8FA3BF)
    val Danger = Color(0xFFFF7A7A)
    val Warning = Color(0xFFFFC46B)
    val Success = Color(0xFF6FE3A1)
    val Outline = Color(0xFF1D2C45)
}

private val Scheme = darkColorScheme(
    primary = PaynexColors.Lime,
    onPrimary = Color(0xFF07130A),
    secondary = PaynexColors.Ink,
    background = PaynexColors.Canvas,
    onBackground = PaynexColors.Ink,
    surface = PaynexColors.Panel,
    onSurface = PaynexColors.Ink,
    surfaceVariant = PaynexColors.PanelDeep,
    onSurfaceVariant = PaynexColors.Muted,
    error = PaynexColors.Danger,
    outline = PaynexColors.Outline,
)

private val PaynexTypography = Typography(
    headlineSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 22.sp, color = PaynexColors.Ink),
    titleMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = PaynexColors.Ink),
    bodyMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 14.sp, color = PaynexColors.Ink),
    bodySmall = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 12.sp, color = PaynexColors.Muted),
    labelSmall = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 11.sp, fontWeight = FontWeight.Medium, color = PaynexColors.Muted),
)

@Composable
fun PaynexTheme(content: @Composable () -> Unit) {
    // The workspace is a dark console in both system modes: the design language is fixed.
    MaterialTheme(
        colorScheme = Scheme,
        typography = PaynexTypography,
        content = content,
    )
}
