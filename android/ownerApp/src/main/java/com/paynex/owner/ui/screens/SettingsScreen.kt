package com.paynex.owner.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.ui.PaynexColors
import com.paynex.owner.ui.UiState
import com.paynex.owner.ui.WorkspaceCatalog
import com.paynex.owner.ui.WorkspaceViewModel

@Composable
fun SettingsScreen(state: UiState, viewModel: WorkspaceViewModel) {
    var baseUrl by remember { mutableStateOf(viewModel.repository.baseUrl) }
    val session = state.session

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp).verticalScroll(rememberScrollState())) {
        Spacer(Modifier.height(12.dp))
        Text("Account", fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = PaynexColors.Ink)
        Spacer(Modifier.height(10.dp))
        Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel)) {
            Column(Modifier.padding(14.dp)) {
                Line("Owner", session?.ownerEmail?.ifBlank { "unknown" } ?: "signed out")
                Line("Auth method", session?.authMethod ?: "—")
                Line("Session", session?.sessionId?.take(12)?.ifBlank { "—" } ?: "—")
                Line("Modules", "${WorkspaceCatalog.ROUTE_COUNT} routes · ${WorkspaceCatalog.apiBacked.size} API-backed")
                Line("Backend gaps", WorkspaceCatalog.backendMissing.joinToString { it.id })
            }
        }
        Spacer(Modifier.height(14.dp))
        OutlinedTextField(
            value = baseUrl,
            onValueChange = { baseUrl = it; viewModel.repository.baseUrl = it },
            label = { Text("Worker base URL") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { viewModel.refreshSession() }) { Text("Refresh session") }
            Button(onClick = { viewModel.signOut() }) { Text("Sign out") }
        }
        Spacer(Modifier.height(14.dp))
        Text(
            "Signing out revokes the session on the Worker and clears the Keystore-encrypted refresh token. The Admin Key is never stored.",
            fontSize = 10.sp, color = PaynexColors.Muted,
        )
        state.notice?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, fontSize = 12.sp, color = PaynexColors.Lime)
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun Line(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Text(label, fontSize = 12.sp, color = PaynexColors.Muted, modifier = Modifier.fillMaxWidth(0.34f))
        Text(value, fontSize = 12.sp, color = PaynexColors.Ink)
    }
}
