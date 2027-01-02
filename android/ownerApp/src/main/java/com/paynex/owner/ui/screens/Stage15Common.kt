package com.paynex.owner.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TextFieldColors
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.ui.components.PaynexSolidCard
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTokens

@Composable
fun stage15FieldColors(): TextFieldColors {
    val c = LocalPaynexColors.current
    return OutlinedTextFieldDefaults.colors(
        focusedBorderColor = c.accentCyan,
        unfocusedBorderColor = c.glassBorder,
        focusedLabelColor = c.accentCyan,
        unfocusedLabelColor = c.textMuted,
        focusedTextColor = c.textPrimary,
        unfocusedTextColor = c.textPrimary,
        cursorColor = c.accentCyan,
        focusedContainerColor = c.glassFill,
        unfocusedContainerColor = c.glassFill
    )
}

@Composable
fun Eyebrow15(text: String, color: Color) {
    Text(
        text = text.uppercase(),
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.Bold,
        letterSpacing = 1.2.sp,
        color = color
    )
}

@Composable
fun SectionCard(title: String, subtitle: String = "", content: @Composable ColumnScope.() -> Unit) {
    val c = LocalPaynexColors.current
    PaynexSolidCard {
        Text(title, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
        if (subtitle.isNotBlank()) {
            Spacer(Modifier.height(2.dp))
            Text(subtitle, fontSize = 12.sp, color = c.textMuted)
        }
        Spacer(Modifier.height(12.dp))
        content()
    }
}

@Composable
fun ToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    enabled: Boolean = true
) {
    val c = LocalPaynexColors.current
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
            if (subtitle.isNotBlank()) Text(subtitle, fontSize = 12.sp, color = c.textMuted)
        }
        Spacer(Modifier.width(12.dp))
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            enabled = enabled,
            colors = SwitchDefaults.colors( // HTML #sw: cyan track, white knob
                checkedThumbColor = Color.White,
                checkedTrackColor = c.accentCyan,
                uncheckedThumbColor = Color.White,
                uncheckedTrackColor = Color(0xFF40566B),
                uncheckedBorderColor = Color.Transparent
            )
        )
    }
}

@Composable
fun Field15(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    keyboardType: KeyboardType = KeyboardType.Text,
    singleLine: Boolean = true,
    password: Boolean = false
) {
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        label = { Text(label) },
        singleLine = singleLine,
        minLines = if (singleLine) 1 else 3,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
        visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
        shape = PaynexTokens.RadiusButton,
        colors = stage15FieldColors(),
        modifier = modifier.fillMaxWidth()
    )
}

@Composable
fun ChipRow15(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    val c = LocalPaynexColors.current
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        options.forEach { (key, label) ->
            val isSelected = selected == key
            FilterChip(
                selected = isSelected,
                onClick = { onSelect(key) },
                label = { Text(label, fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Normal) },
                colors = FilterChipDefaults.filterChipColors(
                    containerColor = c.glassFill,
                    labelColor = c.textSecondary,
                    selectedContainerColor = c.accentCyan.copy(alpha = 0.24f),
                    selectedLabelColor = c.textPrimary
                ),
                border = FilterChipDefaults.filterChipBorder(
                    enabled = true,
                    selected = isSelected,
                    borderColor = c.glassBorder,
                    selectedBorderColor = c.accentCyan
                )
            )
        }
    }
}

@Composable
fun Badge15(text: String, tint: Color) {
    Surface(
        shape = PaynexTokens.RadiusPill,
        color = tint.copy(alpha = 0.14f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.45f))
    ) {
        Text(
            text, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = tint, // HTML .pill
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp), maxLines = 1
        )
    }
}

@Composable
fun PrimarySmallButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    val c = LocalPaynexColors.current
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = PaynexTokens.RadiusButton,
        colors = ButtonDefaults.buttonColors(containerColor = Color.Transparent, contentColor = PaynexTokens.OnAccent),
        modifier = modifier.height(48.dp).background(PaynexTokens.BrandGradientHorizontal, PaynexTokens.RadiusButton) // HTML .a.p
    ) { Text(text, fontWeight = FontWeight.Bold, maxLines = 1) }
}

@Composable
fun GhostSmallButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color? = null) {
    val c = LocalPaynexColors.current
    val color = tint ?: c.textPrimary
    OutlinedButton(
        onClick = onClick,
        shape = PaynexTokens.RadiusButton,
        border = BorderStroke(1.dp, c.glassBorder),
        colors = ButtonDefaults.outlinedButtonColors(contentColor = color),
        modifier = modifier.height(48.dp)
    ) { Text(text, fontWeight = FontWeight.SemiBold, maxLines = 1) }
}

@Composable
fun HubRow(icon: ImageVector, title: String, subtitle: String, badge: String = "", onClick: () -> Unit) {
    val c = LocalPaynexColors.current
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth()
            .clip(PaynexTokens.RadiusButton)
            .clickable { onClick() }
            .padding(vertical = 10.dp) // HTML .o
    ) {
        Box( // HTML .r: 36px, radius 12, cyan 14%
            modifier = Modifier.size(36.dp).clip(PaynexTokens.RadiusChip)
                .background(c.accentCyan.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center
        ) { Icon(icon, contentDescription = null, tint = c.accentCyan, modifier = Modifier.size(20.dp)) }
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = c.textPrimary)
            Text(subtitle, fontSize = 12.sp, color = c.textMuted, maxLines = 2)
        }
        if (badge.isNotBlank()) {
            Badge15(badge, c.confirmed)
            Spacer(Modifier.width(6.dp))
        }
        Icon(Icons.Rounded.ChevronRight, contentDescription = null, tint = c.textMuted, modifier = Modifier.size(22.dp))
    }
}

@Composable
fun SubScreenHeader(title: String, subtitle: String, onBack: () -> Unit) {
    val c = LocalPaynexColors.current
    Row(verticalAlignment = Alignment.CenterVertically) {
        Surface(shape = CircleShape, color = c.glassFill, border = BorderStroke(1.dp, c.glassBorder)) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "Back", tint = c.textPrimary)
            }
        }
        Spacer(Modifier.width(12.dp))
        Column {
            Text(title, style = MaterialTheme.typography.titleLarge, color = c.textPrimary)
            if (subtitle.isNotBlank()) Text(subtitle, fontSize = 12.sp, color = c.textMuted)
        }
    }
}

@Composable
fun Divider15() {
    val c = LocalPaynexColors.current
    Spacer(Modifier.height(10.dp))
    HorizontalDivider(color = c.glassBorder)
    Spacer(Modifier.height(10.dp))
}

@Composable
fun Empty15(text: String) {
    val c = LocalPaynexColors.current
    Text(text, style = MaterialTheme.typography.bodyMedium, color = c.textMuted)
}

@Composable
fun InfoBanner15(text: String, tint: Color) {
    Surface(
        shape = PaynexTokens.RadiusButton,
        color = tint.copy(alpha = 0.12f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.4f)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Text(text, fontSize = 12.sp, color = tint, modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp))
    }
}
