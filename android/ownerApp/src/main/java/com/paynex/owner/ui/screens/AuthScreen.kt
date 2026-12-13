package com.paynex.owner.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.paynex.owner.ui.PaynexColors
import com.paynex.owner.ui.UiState
import com.paynex.owner.ui.WorkspaceViewModel
import kotlinx.coroutines.launch

/**
 * Owner sign-in. The Admin Key is sent once to the Worker and never stored; Google
 * sign-in uses the Worker-issued nonce so an ID token cannot be replayed.
 */
@Composable
fun AuthScreen(state: UiState, viewModel: WorkspaceViewModel) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var adminKey by remember { mutableStateOf("") }

    Column(
        Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("PAYNEX", fontSize = 26.sp, fontWeight = FontWeight.SemiBold, color = PaynexColors.Lime)
        Text("Owner workspace", fontSize = 13.sp, color = PaynexColors.Muted)
        Spacer(Modifier.height(28.dp))

        Button(
            onClick = {
                if (state.googleClientId.isBlank()) {
                    viewModel.reportAuthError("Google sign-in is not configured: /api/config publishes no google_client_id.")
                    return@Button
                }
                viewModel.googleNonce(onReady = { nonce ->
                    scope.launch {
                        try {
                            val manager = CredentialManager.create(context)
                            val request = GetCredentialRequest.Builder()
                                .addCredentialOption(
                                    GetGoogleIdOption.Builder()
                                        .setFilterByAuthorizedAccounts(false)
                                        .setServerClientId(state.googleClientId)
                                        .setNonce(nonce)
                                        .build()
                                )
                                .build()
                            val credential = manager.getCredential(context, request).credential
                            if (credential is CustomCredential &&
                                credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL
                            ) {
                                val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
                                viewModel.signInWithGoogle(idToken, nonce)
                            } else {
                                viewModel.reportAuthError("Google returned no ID token for this device.")
                            }
                        } catch (error: Exception) {
                            viewModel.reportAuthError(error.message ?: "Google sign-in failed")
                        }
                    }
                }, onError = { viewModel.reportAuthError(it) })
            },
            enabled = !state.authBusy,
            colors = ButtonDefaults.buttonColors(containerColor = PaynexColors.Lime),
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Continue with Google", color = PaynexColors.Canvas) }

        Spacer(Modifier.height(18.dp))
        Text("or sign in with the owner Admin Key", fontSize = 11.sp, color = PaynexColors.Muted)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = adminKey,
            onValueChange = { adminKey = it },
            label = { Text("Admin key") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(10.dp))
        Button(
            onClick = { viewModel.signInWithAdminKey(adminKey) },
            enabled = !state.authBusy && adminKey.isNotBlank(),
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Sign in") }

        if (state.authBusy) {
            Spacer(Modifier.height(16.dp))
            CircularProgressIndicator(color = PaynexColors.Lime)
        }
        state.authError?.let {
            Spacer(Modifier.height(14.dp))
            Text(it, color = PaynexColors.Danger, fontSize = 12.sp)
        }
        Spacer(Modifier.height(18.dp))
        Text(
            "The Admin Key is verified by the Worker and never stored on this device. Only a rotating refresh token is kept, encrypted by the Android Keystore.",
            fontSize = 10.sp,
            color = PaynexColors.Muted,
        )
    }
}
