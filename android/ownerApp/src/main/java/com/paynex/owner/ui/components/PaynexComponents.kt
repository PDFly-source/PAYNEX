package com.paynex.owner.ui.components

import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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

@Composable
fun PaynexLogoImage(modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(id = R.drawable.paynex_logo),
        contentDescription = "PAYNEX",
        contentScale = ContentScale.Fit,
        modifier = modifier
    )
}

@Composable
fun PaynexPrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(56.dp)
            .clip(PaynexTokens.RadiusButton)
            .background(
                brush = PaynexTokens.BrandGradient,
                alpha = if (enabled && !loading) 1f else 0.45f
            )
            .clickable(enabled = enabled && !loading, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        if (loading) {
            CircularProgressIndicator(
                modifier = Modifier.size(22.dp),
                color = PaynexTokens.BgDark,
                strokeWidth = 2.5.dp
            )
        } else {
            Text(
                text = text,
                color = PaynexTokens.BgDark,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 15.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
fun PaynexSolidCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    val c = LocalPaynexColors.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = PaynexTokens.RadiusCard,
        color = c.surface,
        border = BorderStroke(1.dp, c.glassBorder)
    ) {
        Column(
            modifier = Modifier.padding(20.dp),
            content = content
        )
    }
}

@Composable
fun PaynexHeroCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    val c = LocalPaynexColors.current
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = PaynexTokens.RadiusHero,
        color = c.surface,
        border = BorderStroke(1.dp, c.glassBorder)
    ) {
        Column(
            modifier = Modifier.padding(20.dp),
            content = content
        )
    }
}

@Composable
fun PaynexGlassHeader(
    title: String,
    subtitle: String? = null,
    trailing: (@Composable () -> Unit)? = null
) {
    val c = LocalPaynexColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(c.glassFill)
            .border(width = 1.dp, color = c.glassBorder)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        PaynexLogoImage(
            modifier = Modifier
                .size(36.dp)
                .clip(PaynexTokens.RadiusButton)
        )
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                color = c.textPrimary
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
}

@Composable
fun StatusPill(status: String) {
    val c = LocalPaynexColors.current
    val (label, tint) = when (status.lowercase()) {
        "confirmed" -> "Confirmed by owner" to c.confirmed
        "observed_paid" -> "Observed paid" to c.observed
        "pending" -> "Pending" to c.pending
        "rejected" -> "Rejected" to c.error
        "expired" -> "Expired" to c.textMuted
        "cancelled" -> "Cancelled" to c.textMuted
        else -> status to c.textSecondary
    }
    Box(
        modifier = Modifier
            .clip(PaynexTokens.RadiusPill)
            .background(tint.copy(alpha = 0.16f))
            .border(1.dp, tint.copy(alpha = 0.45f), PaynexTokens.RadiusPill)
            .padding(horizontal = 10.dp, vertical = 4.dp)
    ) {
        Text(
            text = label,
            color = tint,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1
        )
    }
}

@Composable
fun QrCodeCard(payload: String, modifier: Modifier = Modifier) {
    val bitmap = remember(payload) { generateQrBitmap(payload, 512) }
    // QR card is always solid white #FFFFFF with black QR
    Surface(
        modifier = modifier,
        shape = PaynexTokens.RadiusCard,
        color = Color.White,
        shadowElevation = 4.dp
    ) {
        Box(
            modifier = Modifier.padding(16.dp),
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

@Composable
fun PaynexBottomBar(
    currentTab: OwnerTab,
    onSelect: (OwnerTab) -> Unit
) {
    val c = LocalPaynexColors.current
    val items = listOf(OwnerTab.Home, OwnerTab.Orders, OwnerTab.Collect, OwnerTab.Money, OwnerTab.More)
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .background(c.glassFill)
            .border(1.dp, c.glassBorder)
            .navigationBarsPadding()
            .padding(horizontal = 8.dp, vertical = 8.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceAround,
            verticalAlignment = Alignment.CenterVertically
        ) {
            items.forEach { tab ->
                val selected = tab == currentTab
                if (tab == OwnerTab.Collect) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .offset(y = (-6).dp)
                            .clip(PaynexTokens.RadiusPill)
                            .clickable { onSelect(tab) }
                            .padding(horizontal = 8.dp, vertical = 2.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(52.dp)
                                .clip(CircleShape)
                                .background(PaynexTokens.BrandGradient),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = tab.icon,
                                contentDescription = tab.label,
                                tint = PaynexTokens.BgDark,
                                modifier = Modifier.size(26.dp)
                            )
                        }
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = tab.label,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) c.accentCyan else c.textSecondary
                        )
                    }
                } else {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        modifier = Modifier
                            .defaultMinSize(minWidth = 56.dp, minHeight = 48.dp)
                            .clip(PaynexTokens.RadiusButton)
                            .clickable { onSelect(tab) }
                            .padding(horizontal = 8.dp, vertical = 6.dp)
                    ) {
                        Icon(
                            imageVector = tab.icon,
                            contentDescription = tab.label,
                            tint = if (selected) c.accentCyan else c.textMuted,
                            modifier = Modifier.size(22.dp)
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = tab.label,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) c.accentCyan else c.textMuted
                        )
                    }
                }
            }
        }
    }
}
