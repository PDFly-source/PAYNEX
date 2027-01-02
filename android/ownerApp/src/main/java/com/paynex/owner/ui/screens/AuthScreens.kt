package com.paynex.owner.ui.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material.icons.rounded.VpnKey
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.OwnerUiState
import com.paynex.owner.ui.components.PaynexLogoImage
import com.paynex.owner.ui.theme.ManropeFontFamily

// Exact auth tokens from PAYNEX-ONE-Premium-Gateway-Plan.md §2.1
// (390x844 reference, 1px = 1dp). Auth is a fixed dark liquid-glass design.
private val AuthBgTop = Color(0xFF03101F)
private val AuthBgBottom = Color(0xFF0A2A44)
private val AuthText = Color(0xFFF3F9FF)
private val AuthTagline = Color(0xFFBCD0E4)
private val AuthBody = Color(0xFFCFDEEE)
private val AuthFooter = Color(0xFFC3D5E8)
private val AuthPlaceholder = Color(0xFFA9BDD3)
private val AuthCyan = Color(0xFF19D3FF)
private val AuthCyanSoft = Color(0xFF7FE8FF)
private val AuthGreen = Color(0xFFA6EE5A)
private val AuthGreenSoft = Color(0xFFB6F27A)
private val AuthOnAccent = Color(0xFF032038)
private val AuthInputFill = Color(0x80020E1C) // rgba(2,14,28,.50)
private val AuthError = Color(0xFFFF8A8A)
private val AuthPending = Color(0xFFF2B84B) // HTML amber

private val AuthBgBrush = Brush.verticalGradient(listOf(AuthBgTop, AuthBgBottom))

private val AuthTitleBrush = Brush.linearGradient(
    colorStops = arrayOf(
        0f to Color.White,
        0.35f to Color.White,
        0.70f to AuthCyanSoft,
        1f to AuthGreenSoft
    )
)

private val AuthGoogleBrush = Brush.linearGradient(
    colors = listOf(Color(0xFF5FE6FF), Color(0xFF12B4EE))
)

private val AuthCardShape = RoundedCornerShape(36.dp)
private val AuthPillShape = RoundedCornerShape(999.dp)
private val AuthInputShape = RoundedCornerShape(18.dp)

/** Navy gradient + cyan / green / blue orbs at the exact §2.1 positions. */
@Composable
private fun AuthBackground(content: @Composable BoxScope.() -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(AuthBgBrush)
            .clipToBounds()
    ) {
        // Cyan orb 260dp at (-90, 190): #19D3FF -> #0A5FAE 55% -> transparent 72%
        Box(
            modifier = Modifier
                .offset(x = (-90).dp, y = 190.dp)
                .size(260.dp)
                .background(
                    Brush.radialGradient(
                        colorStops = arrayOf(
                            0f to AuthCyan.copy(alpha = 0.55f),
                            0.55f to Color(0xFF0A5FAE).copy(alpha = 0.38f),
                            0.72f to Color.Transparent,
                            1f to Color.Transparent
                        )
                    ),
                    CircleShape
                )
        )
        // Green orb 240dp at (230, 440): #A6EE5A -> #0F8F7A -> transparent
        Box(
            modifier = Modifier
                .offset(x = 230.dp, y = 440.dp)
                .size(240.dp)
                .background(
                    Brush.radialGradient(
                        colorStops = arrayOf(
                            0f to AuthGreen.copy(alpha = 0.42f),
                            0.55f to Color(0xFF0F8F7A).copy(alpha = 0.30f),
                            0.78f to Color.Transparent,
                            1f to Color.Transparent
                        )
                    ),
                    CircleShape
                )
        )
        // Blue orb 220dp at (20, 640): #2A6DF0 -> transparent 68%
        Box(
            modifier = Modifier
                .offset(x = 20.dp, y = 640.dp)
                .size(220.dp)
                .background(
                    Brush.radialGradient(
                        colorStops = arrayOf(
                            0f to Color(0xFF2A6DF0).copy(alpha = 0.45f),
                            0.68f to Color.Transparent,
                            1f to Color.Transparent
                        )
                    ),
                    CircleShape
                )
        )
        content()
    }
}

/** Logo 120dp, radius 30, white .18 ring, cyan .28 shadow. One existing drawable. */
@Composable
private fun AuthLogo(modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(30.dp)
    Box(
        modifier = modifier
            .size(120.dp)
            .shadow(
                elevation = 24.dp,
                shape = shape,
                ambientColor = AuthCyan.copy(alpha = 0.28f),
                spotColor = AuthCyan.copy(alpha = 0.28f)
            )
            .clip(shape)
            .border(1.dp, Color.White.copy(alpha = 0.18f), shape)
    ) {
        PaynexLogoImage(modifier = Modifier.fillMaxSize())
    }
}

/** Gradient PAYNEX ONE title: Manrope 800, 32/40, letter-spacing .04em. */
@Composable
private fun AuthTitle() {
    Text(
        text = "PAYNEX ONE",
        style = TextStyle(
            brush = AuthTitleBrush,
            fontFamily = ManropeFontFamily,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 32.sp,
            lineHeight = 40.sp,
            letterSpacing = 1.28.sp
        ),
        textAlign = TextAlign.Center
    )
}

/**
 * Liquid-glass card: radius 36, padding 24 vertical / 20 horizontal,
 * 145° gradient white .14 -> white .04 @40% -> rgba(8,30,52,.45),
 * 1dp white .20 border, inset top highlight + bottom cyan glow simulated
 * with overlays (no backdrop-blur dependency; translucent fallback per plan).
 */
@Composable
private fun AuthGlassCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .widthIn(max = 400.dp)
            .shadow(
                elevation = 24.dp,
                shape = AuthCardShape,
                ambientColor = Color.Black.copy(alpha = 0.40f),
                spotColor = Color.Black.copy(alpha = 0.40f)
            )
            .clip(AuthCardShape)
            .background(
                Brush.linearGradient(
                    colorStops = arrayOf(
                        0f to Color.White.copy(alpha = 0.14f),
                        0.40f to Color.White.copy(alpha = 0.04f),
                        1f to Color(0x73081E34) // rgba(8,30,52,.45)
                    ),
                    start = Offset(0f, 0f),
                    end = Offset(600f, 900f)
                )
            )
            .border(1.dp, Color.White.copy(alpha = 0.20f), AuthCardShape)
    ) {
        // Inset top highlight (white .40 fading down)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .align(Alignment.TopCenter)
                .background(
                    Brush.verticalGradient(
                        listOf(Color.White.copy(alpha = 0.16f), Color.Transparent)
                    )
                )
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .align(Alignment.TopCenter)
                .background(
                    Brush.horizontalGradient(
                        listOf(
                            Color.Transparent,
                            Color.White.copy(alpha = 0.40f),
                            Color.Transparent
                        )
                    )
                )
        )
        // Bottom cyan glow
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(72.dp)
                .align(Alignment.BottomCenter)
                .background(
                    Brush.verticalGradient(
                        listOf(Color.Transparent, AuthCyan.copy(alpha = 0.14f))
                    )
                )
        )
        Column(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 24.dp) // HTML main padding,
            content = content
        )
    }
}

/** Press scale .97 wrapper modifier for pill buttons. */
@Composable
private fun Modifier.pressScale(interactionSource: MutableInteractionSource): Modifier {
    val pressed by interactionSource.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (pressed) 0.97f else 1f,
        label = "authPressScale"
    )
    return this.graphicsLayer(scaleX = scale, scaleY = scale)
}

/** Google pill: 56dp, gradient #5FE6FF -> #12B4EE, white .55 border, 40dp white chip. */
@Composable
private fun GoogleSignInPill(loading: Boolean, onClick: () -> Unit) {
    val interactionSource = remember { MutableInteractionSource() }
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(56.dp)
            .pressScale(interactionSource)
            .shadow(
                elevation = 14.dp,
                shape = AuthPillShape,
                ambientColor = AuthCyan.copy(alpha = 0.35f),
                spotColor = AuthCyan.copy(alpha = 0.35f)
            )
            .clip(AuthPillShape)
            .background(AuthGoogleBrush, AuthPillShape)
            .border(1.dp, Color.White.copy(alpha = 0.55f), AuthPillShape)
            .clickable(
                interactionSource = interactionSource,
                indication = ripple(color = Color.White),
                enabled = !loading,
                onClick = onClick
            ),
        contentAlignment = Alignment.Center
    ) {
        // 40dp white chip at left 7 / top 7, person icon #334155
        Box(
            modifier = Modifier
                .align(Alignment.CenterStart)
                .padding(start = 7.dp)
                .size(40.dp)
                .clip(CircleShape)
                .background(Color.White, CircleShape),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                imageVector = Icons.Rounded.Person,
                contentDescription = null,
                tint = Color(0xFF334155),
                modifier = Modifier.size(22.dp)
            )
        }
        if (loading) {
            CircularProgressIndicator(
                modifier = Modifier.size(22.dp),
                color = AuthOnAccent,
                strokeWidth = 2.5.dp
            )
        } else {
            Text(
                text = "Continue with Google",
                color = AuthOnAccent,
                fontFamily = ManropeFontFamily,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

/** Admin / confirm pill: 50dp (admin) with disabled white .05 / #8FA3BA state. */
@Composable
private fun AuthActionPill(
    text: String,
    enabled: Boolean,
    loading: Boolean,
    heightDp: Int,
    onClick: () -> Unit
) {
    val interactionSource = remember { MutableInteractionSource() }
    val active = enabled && !loading
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(heightDp.dp)
            .pressScale(interactionSource)
            .clip(AuthPillShape)
            .then(
                if (active) Modifier.background(AuthGoogleBrush, AuthPillShape)
                else Modifier.background(Color.White.copy(alpha = 0.05f), AuthPillShape)
            )
            .border(
                1.dp,
                if (active) Color.White.copy(alpha = 0.55f) else Color.White.copy(alpha = 0.14f),
                AuthPillShape
            )
            .clickable(
                interactionSource = interactionSource,
                indication = ripple(color = Color.White),
                enabled = active,
                onClick = onClick
            ),
        contentAlignment = Alignment.Center
    ) {
        if (loading) {
            CircularProgressIndicator(
                modifier = Modifier.size(20.dp),
                color = AuthOnAccent,
                strokeWidth = 2.5.dp
            )
        } else {
            Text(
                text = text,
                color = if (active) AuthOnAccent else Color(0xFF8FA3BA),
                fontFamily = ManropeFontFamily,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

/**
 * Dark glass input: 52dp, radius 18, rgba(2,14,28,.50) fill, white .25 border
 * (cyan focus glow), leading icon, placeholder, optional trailing eye toggle.
 */
@Composable
private fun AuthTextField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    leadingIcon: ImageVector?,
    modifier: Modifier = Modifier,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    trailing: (@Composable () -> Unit)? = null
) {
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier = modifier
            .fillMaxWidth()
            .height(52.dp)
            .clip(AuthInputShape)
            .background(AuthInputFill, AuthInputShape)
            .border(
                1.dp,
                if (focused) AuthCyan.copy(alpha = 0.75f) else Color.White.copy(alpha = 0.25f),
                AuthInputShape
            )
            .padding(start = 14.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (leadingIcon != null) {
            Icon(
                imageVector = leadingIcon,
                contentDescription = null,
                tint = AuthPlaceholder,
                modifier = Modifier.size(20.dp)
            )
            Spacer(Modifier.width(10.dp))
        }
        Box(modifier = Modifier.weight(1f)) {
            if (value.isEmpty()) {
                Text(
                    text = placeholder,
                    color = AuthPlaceholder,
                    fontSize = 14.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                visualTransformation = visualTransformation,
                keyboardOptions = keyboardOptions,
                textStyle = TextStyle(color = AuthText, fontSize = 15.sp),
                cursorBrush = SolidColor(AuthCyan),
                modifier = Modifier
                    .fillMaxWidth()
                    .onFocusChanged { focused = it.isFocused }
                    .semantics { contentDescription = placeholder }
            )
        }
        trailing?.invoke()
    }
}

@Composable
private fun AuthErrorBanner(message: String, onClearError: (() -> Unit)?) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .widthIn(max = 400.dp)
            .clip(RoundedCornerShape(20.dp))
            .background(AuthError.copy(alpha = 0.14f), RoundedCornerShape(20.dp))
            .border(1.dp, AuthError.copy(alpha = 0.45f), RoundedCornerShape(20.dp))
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = message,
            color = AuthError,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            modifier = Modifier.weight(1f)
        )
        if (onClearError != null) {
            TextButton(onClick = onClearError) {
                Text("Dismiss", color = AuthText, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
fun SplashScreen() {
    AuthBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .padding(PaynexTokens.ScreenPadding),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            AuthLogo()
            Spacer(Modifier.height(20.dp))
            AuthTitle()
            Spacer(Modifier.height(6.dp))
            Text(
                text = "Pay • Manage • Grow",
                color = AuthTagline,
                fontSize = 14.sp,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(28.dp))
            CircularProgressIndicator(
                color = AuthCyan,
                strokeWidth = 3.dp,
                modifier = Modifier.size(28.dp)
            )
        }
    }
}

@Composable
fun LoginScreen(
    state: OwnerUiState,
    onSelectBaseUrl: (String) -> Unit,
    onGoogleSignInClick: () -> Unit,
    onAdminKeySignIn: (String) -> Unit,
    onClearError: () -> Unit
) {
    var showAdminKey by remember { mutableStateOf(false) }
    var adminKey by remember { mutableStateOf("") }
    var showKeyText by remember { mutableStateOf(false) }

    AuthBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(Modifier.height(34.dp))
            AuthLogo()
            Spacer(Modifier.height(16.dp))
            AuthTitle()
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Pay • Manage • Grow",
                color = AuthTagline,
                fontSize = 14.sp,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(24.dp))

            if (!state.errorMessage.isNullOrBlank()) {
                AuthErrorBanner(message = state.errorMessage, onClearError = onClearError)
                Spacer(Modifier.height(16.dp))
            }

            AuthGlassCard {
                Text(
                    text = "Owner Sign-In",
                    color = AuthText,
                    fontFamily = ManropeFontFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp,
                    lineHeight = 28.sp
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    text = "Personal UPI collection into your own UPI ID. Money goes directly from payer to you. PAYNEX never holds funds.",
                    color = AuthBody,
                    fontSize = 13.sp,
                    lineHeight = 19.sp
                )
                Spacer(Modifier.height(12.dp))

                // STAGING banner (kept)
                Box(
                    modifier = Modifier
                        .clip(AuthPillShape)
                        .background(AuthPending.copy(alpha = 0.14f), AuthPillShape)
                        .border(1.dp, AuthPending.copy(alpha = 0.45f), AuthPillShape)
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = "STAGING ONLY (Stage 1) • paynex-api-v2-staging",
                        color = AuthPending,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Spacer(Modifier.height(12.dp))

                // No email button: email auth is not real, so it stays hidden.
                GoogleSignInPill(
                    loading = state.loading,
                    onClick = onGoogleSignInClick
                )
                Spacer(Modifier.height(12.dp))

                // Admin key divider row: h40, border-top white .16, key icon,
                // label 14 w700 #6FE4FF. Tapping toggles the fallback fields.
                Column(modifier = Modifier.fillMaxWidth()) {
                    HorizontalDivider(color = Color.White.copy(alpha = 0.16f), thickness = 1.dp)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .clickable { showAdminKey = !showAdminKey }
                            .padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.VpnKey,
                            contentDescription = null,
                            tint = Color(0xFF6FE4FF),
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = if (showAdminKey) "Hide Admin Key Fallback" else "Use Admin Key Fallback",
                            color = Color(0xFF6FE4FF),
                            fontWeight = FontWeight.Bold,
                            fontSize = 14.sp,
                            modifier = Modifier.weight(1f)
                        )
                        Icon(
                            imageVector = if (showAdminKey) {
                                Icons.Rounded.KeyboardArrowUp
                            } else {
                                Icons.Rounded.KeyboardArrowDown
                            },
                            contentDescription = null,
                            tint = Color(0xFF6FE4FF),
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }

                if (showAdminKey) {
                    Spacer(Modifier.height(12.dp))
                    AuthTextField(
                        value = adminKey,
                        onValueChange = { adminKey = it },
                        placeholder = "64-char Hex Admin Key",
                        leadingIcon = Icons.Rounded.Lock,
                        visualTransformation = if (showKeyText) {
                            VisualTransformation.None
                        } else {
                            PasswordVisualTransformation()
                        },
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
                        trailing = {
                            IconButton(
                                onClick = { showKeyText = !showKeyText },
                                modifier = Modifier.size(40.dp)
                            ) {
                                Icon(
                                    imageVector = if (showKeyText) {
                                        Icons.Rounded.VisibilityOff
                                    } else {
                                        Icons.Rounded.Visibility
                                    },
                                    contentDescription = "Toggle key visibility",
                                    tint = AuthPlaceholder,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                        }
                    )
                    Spacer(Modifier.height(12.dp))
                    AuthActionPill(
                        text = "Sign In with Admin Key",
                        enabled = adminKey.isNotBlank(),
                        loading = state.loading,
                        heightDp = 50,
                        onClick = { onAdminKeySignIn(adminKey) }
                    )
                }
            }

            Spacer(Modifier.height(22.dp))
            Text(
                text = "Bank verified: No • Owner allowlist enforced server-side",
                color = AuthFooter,
                fontSize = 12.sp,
                textAlign = TextAlign.Center
            )
        }
    }
}

@Composable
fun FirstRunSetupScreen(
    state: OwnerUiState,
    onConfirm: (String, String) -> Unit,
    onSignOut: () -> Unit
) {
    var upiId by remember(state.profile.upiId) { mutableStateOf(state.profile.upiId) }
    var payeeName by remember(state.profile.payeeName) { mutableStateOf(state.profile.payeeName) }

    AuthBackground {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(Modifier.height(34.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .widthIn(max = 400.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .border(1.dp, Color.White.copy(alpha = 0.18f), RoundedCornerShape(14.dp))
                ) {
                    PaynexLogoImage(modifier = Modifier.fillMaxSize())
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Confirm Personal UPI",
                        color = AuthText,
                        fontFamily = ManropeFontFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp,
                        lineHeight = 24.sp
                    )
                    Text(
                        text = state.ownerEmail,
                        color = AuthTagline,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                TextButton(onClick = onSignOut) {
                    Text("Sign out", color = AuthError, fontWeight = FontWeight.SemiBold)
                }
            }
            Spacer(Modifier.height(20.dp))

            if (!state.errorMessage.isNullOrBlank()) {
                AuthErrorBanner(message = state.errorMessage, onClearError = null)
                Spacer(Modifier.height(16.dp))
            }

            AuthGlassCard {
                Text(
                    text = "First-Run UPI Setup",
                    color = AuthText,
                    fontFamily = ManropeFontFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 21.sp,
                    lineHeight = 28.sp
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    text = "Collection is enabled only after you confirm your personal UPI ID and payee name.",
                    color = AuthBody,
                    fontSize = 13.sp,
                    lineHeight = 19.sp
                )
                Spacer(Modifier.height(16.dp))

                Text(
                    text = "Collection UPI ID",
                    color = AuthTagline,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(6.dp))
                AuthTextField(
                    value = upiId,
                    onValueChange = { upiId = it },
                    placeholder = "Collection UPI ID",
                    leadingIcon = null
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    text = "Payee Name (exact)",
                    color = AuthTagline,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold
                )
                Spacer(Modifier.height(6.dp))
                AuthTextField(
                    value = payeeName,
                    onValueChange = { payeeName = it },
                    placeholder = "Payee Name (exact)",
                    leadingIcon = null
                )
                Spacer(Modifier.height(16.dp))

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(AuthInputShape)
                        .background(AuthPending.copy(alpha = 0.12f), AuthInputShape)
                        .border(1.dp, AuthPending.copy(alpha = 0.35f), AuthInputShape)
                        .padding(12.dp)
                ) {
                    Text(
                        text = "Bank verified: No • Money goes payer → your personal UPI directly. PAYNEX never holds money.",
                        color = AuthPending,
                        fontSize = 12.sp,
                        lineHeight = 17.sp
                    )
                }
                Spacer(Modifier.height(20.dp))

                AuthActionPill(
                    text = "Confirm & Enable Collection",
                    enabled = true,
                    loading = state.loading,
                    heightDp = 56,
                    onClick = { onConfirm(upiId, payeeName) }
                )
            }

            Spacer(Modifier.height(22.dp))
            Text(
                text = "Bank verified: No • Owner allowlist enforced server-side",
                color = AuthFooter,
                fontSize = 12.sp,
                textAlign = TextAlign.Center
            )
        }
    }
}
