package com.paynex.owner.ui.screens

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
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
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.ui.ModuleState
import com.paynex.owner.ui.PaynexColors
import com.paynex.owner.ui.WorkspaceRoute
import com.paynex.owner.ui.WorkspaceViewModel

/**
 * LocalProof lives in the same APK. This screen shows real device state (notification
 * access, battery optimisation) and the Worker's verification attempts. Notification
 * evidence is never presented as a bank-confirmed payment.
 */
@Composable
fun LocalProofScreen(route: WorkspaceRoute, viewModel: WorkspaceViewModel, state: ModuleState?) {
    val context = LocalContext.current
    var refreshTick by remember { mutableStateOf(0) }
    val notificationAccess = remember(refreshTick) { hasNotificationAccess(context) }
    val batteryExempt = remember(refreshTick) { isBatteryExempt(context) }

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp).verticalScroll(rememberScrollState())) {
        Header(route)
        Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel)) {
            Column(Modifier.padding(14.dp)) {
                Text("Device status", fontSize = 12.sp, color = PaynexColors.Lime, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                StatusLine("Notification access", notificationAccess)
                StatusLine("Battery optimisation exempt", batteryExempt)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        runCatching {
                            context.startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        }
                        refreshTick++
                    }) { Text("Notification access") }
                    OutlinedButton(onClick = {
                        runCatching {
                            context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        }
                        refreshTick++
                    }) { Text("Battery") }
                }
                Spacer(Modifier.height(8.dp))
                Button(onClick = {
                    runCatching {
                        context.startActivity(Intent().setClassName(context, "com.paynex.localproof.MainActivity").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }
                }) { Text("Open LocalProof enrollment") }
            }
        }
        Spacer(Modifier.height(10.dp))
        Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.PanelDeep)) {
            Column(Modifier.padding(12.dp)) {
                Text(
                    "Observation is evidence only. A notification can move a payment to observed_paid at most; it never sets bank_verified and never confirms a settlement.",
                    fontSize = 10.sp, color = PaynexColors.Muted,
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        Text("Worker verification attempts", fontSize = 12.sp, color = PaynexColors.Lime, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(6.dp))
        when (state) {
            is ModuleState.Loaded -> if (state.rows.isEmpty()) EmptyState() else KeyValueList(state.rows)
            is ModuleState.Failed -> FailedState(state.message) { viewModel.load(route, true) }
            is ModuleState.Unavailable -> UnavailableState(state.reason)
            else -> LoadingState()
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun StatusLine(label: String, enabled: Boolean) {
    Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
        Text(label, fontSize = 12.sp, color = PaynexColors.Muted, modifier = Modifier.fillMaxWidth(0.62f))
        Text(if (enabled) "Enabled" else "Not enabled", fontSize = 12.sp, color = if (enabled) PaynexColors.Success else PaynexColors.Warning)
    }
}

private fun hasNotificationAccess(context: Context): Boolean {
    val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
    return enabled.contains(context.packageName)
}

private fun isBatteryExempt(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return power.isIgnoringBatteryOptimizations(context.packageName)
}
