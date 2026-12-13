package com.paynex.owner.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.paynex.owner.ui.ModuleArchetype
import com.paynex.owner.ui.ModuleRow
import com.paynex.owner.ui.ModuleState
import com.paynex.owner.ui.PaynexColors
import com.paynex.owner.ui.WorkspaceRoute
import com.paynex.owner.ui.WorkspaceViewModel

/** Dispatches a workspace route to its native screen and owns the shared load/error states. */
@Composable
fun ModuleScreen(
    route: WorkspaceRoute,
    state: ModuleState?,
    viewModel: WorkspaceViewModel,
    onOpenModule: (String) -> Unit,
) {
    LaunchedEffect(route.id) { viewModel.load(route) }

    if (route.id == "localproof") {
        LocalProofScreen(route, viewModel, state)
        return
    }
    if (route.archetype == ModuleArchetype.NATIVE) {
        NativeScreenHost(route, viewModel, onOpenModule)
        return
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Header(route)
        when (val current = state) {
            null, ModuleState.Idle, ModuleState.Loading -> LoadingState()
            is ModuleState.Unavailable -> UnavailableState(current.reason)
            is ModuleState.Failed -> FailedState(current.message) { viewModel.load(route, true) }
            is ModuleState.Loaded -> {
                if (current.rows.isEmpty()) EmptyState()
                else when (route.archetype) {
                    ModuleArchetype.OVERVIEW, ModuleArchetype.CHART -> StatGrid(current.rows)
                    ModuleArchetype.ACTIVITY -> ActivityList(current.rows)
                    ModuleArchetype.KV -> KeyValueList(current.rows)
                    else -> DataList(current.rows)
                }
            }
        }
    }
}

@Composable
fun Header(route: WorkspaceRoute) {
    Column(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 8.dp)) {
        Text(route.title, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = PaynexColors.Ink)
        Text(route.description, fontSize = 12.sp, color = PaynexColors.Muted)
        Spacer(Modifier.height(6.dp))
        Text("${route.category} · ${route.backendNote}", fontSize = 10.sp, color = PaynexColors.Lime)
    }
}

@Composable
fun LoadingState() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = PaynexColors.Lime)
    }
}

@Composable
fun EmptyState() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text("No records returned by the Worker.", color = PaynexColors.Muted, fontSize = 13.sp)
    }
}

@Composable
fun FailedState(message: String, onRetry: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(top = 32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(message, color = PaynexColors.Danger, fontSize = 13.sp)
        Spacer(Modifier.height(12.dp))
        OutlinedButton(onClick = onRetry) { Text("Retry") }
    }
}

@Composable
fun UnavailableState(reason: String) {
    Column(Modifier.fillMaxSize().padding(top = 24.dp)) {
        Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.PanelDeep), shape = RoundedCornerShape(16.dp)) {
            Column(Modifier.padding(16.dp)) {
                Text("Not available in the current backend", fontWeight = FontWeight.SemiBold, color = PaynexColors.Warning, fontSize = 14.sp)
                Spacer(Modifier.height(6.dp))
                Text(reason, fontSize = 12.sp, color = PaynexColors.Muted)
                Spacer(Modifier.height(6.dp))
                Text("The web workspace shows the same state. Nothing is fabricated here.", fontSize = 11.sp, color = PaynexColors.Muted)
            }
        }
    }
}

@Composable
fun DataList(rows: List<ModuleRow>) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
        itemsIndexed(rows.chunked(4)) { index, chunk ->
            Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel), shape = RoundedCornerShape(14.dp)) {
                Column(Modifier.padding(12.dp)) {
                    Text("Record ${index + 1}", fontSize = 11.sp, color = PaynexColors.Lime)
                    Spacer(Modifier.height(4.dp))
                    chunk.forEach { row ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 2.dp)) {
                            Text(row.label, fontSize = 12.sp, color = PaynexColors.Muted, modifier = Modifier.weight(1f))
                            Text(row.value.take(40), fontSize = 12.sp, color = PaynexColors.Ink)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun KeyValueList(rows: List<ModuleRow>) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxSize()) {
        items(rows) { row ->
            Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel), shape = RoundedCornerShape(12.dp)) {
                Row(Modifier.fillMaxWidth().padding(12.dp)) {
                    Text(row.label, fontSize = 12.sp, color = PaynexColors.Muted, modifier = Modifier.weight(1f))
                    Text(row.value.take(48), fontSize = 12.sp, color = PaynexColors.Ink)
                }
            }
        }
    }
}

@Composable
fun StatGrid(rows: List<ModuleRow>) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
        items(rows.chunked(2)) { chunk ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                chunk.forEach { row ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel),
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        Column(Modifier.padding(14.dp)) {
                            Text(row.label, fontSize = 11.sp, color = PaynexColors.Muted)
                            Spacer(Modifier.height(6.dp))
                            Text(row.value.take(18), fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = PaynexColors.Ink)
                        }
                    }
                }
                if (chunk.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun ActivityList(rows: List<ModuleRow>) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
        items(rows) { row ->
            Row(Modifier.fillMaxWidth()) {
                Box(Modifier.padding(top = 6.dp).height(8.dp).background(PaynexColors.Lime, RoundedCornerShape(4.dp)).fillMaxWidth(0.02f))
                Column(Modifier.padding(start = 10.dp)) {
                    Text(row.label, fontSize = 12.sp, color = PaynexColors.Ink)
                    Text(row.value.take(80), fontSize = 11.sp, color = PaynexColors.Muted)
                }
            }
        }
    }
}
