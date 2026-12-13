package com.paynex.owner

import android.os.Bundle
import org.json.JSONObject
import org.json.JSONArray
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Ink = Color(0xFF09111F)
private val Panel = Color(0xFF121F32)
private val Cyan = Color(0xFF5DE1E6)
private val Violet = Color(0xFF9B8CFF)
private val Soft = Color(0xFFA8B8CC)
private data class ApiPanelState(val loading: Boolean = false, val data: String = "", val error: String = "")

class NativePremiumWorkspaceActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { PremiumWorkspace() }
    }
}

@Composable
private fun PremiumWorkspace() {
    val appContext = LocalContext.current
    val hostActivity = appContext as? NativePremiumWorkspaceActivity
    val workerBase = hostActivity?.intent?.getStringExtra("worker_base").orEmpty()
    val ownerToken = hostActivity?.intent?.getStringExtra("owner_access_token").orEmpty()
    var apiPanel by remember { mutableStateOf(ApiPanelState()) }
    var selectedId by remember { mutableStateOf("overview") }
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("All") }
    val selected = PremiumModuleCatalog.find(selectedId) ?: PremiumModuleCatalog.modules.first()
    val categories = listOf("All") + PremiumModuleCatalog.categories
    LaunchedEffect(selectedId, workerBase, ownerToken) {
        val route = PremiumModuleCatalog.find(selectedId)?.sourceArgument.orEmpty()
        if (route.startsWith("/api/admin/")) {
            apiPanel = ApiPanelState(loading = true)
            try {
                val response = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    require(workerBase.startsWith("https://")) { "Connect to the PAYNEX Worker first." }
                    require(ownerToken.isNotBlank()) { "A verified Owner session is required for this data." }
                    PaynexApi.ownerRequest(workerBase, route, token = ownerToken)
                }
                val json = response.toString(2)
                apiPanel = ApiPanelState(data = if (json.length > 12000) json.take(12000) + " [response shortened]" else json)
            } catch (error: Exception) {
                apiPanel = ApiPanelState(error = error.message ?: "Unable to load this module.")
            }
        } else {
            apiPanel = ApiPanelState()
        }
    }
    val visible = PremiumModuleCatalog.modules.filter {
        (category == "All" || it.category == category) &&
            (query.isBlank() || (it.title + " " + it.description + " " + it.category).contains(query, true))
    }

    MaterialTheme(colorScheme = darkColorScheme(
        primary = Cyan, secondary = Violet, background = Ink, surface = Panel,
        onBackground = Color.White, onSurface = Color.White
    )) {
        Row(Modifier.fillMaxSize().background(Ink)) {
            Column(Modifier.width(76.dp).fillMaxHeight().background(Color(0xFF0D1929)).padding(vertical = 16.dp),
                horizontalAlignment = Alignment.CenterHorizontally) {
                Text("P", color = Cyan, fontSize = 27.sp, fontWeight = FontWeight.Black)
                Spacer(Modifier.height(20.dp))
                Text("60", color = Violet, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(18.dp))
                listOf("⌂" to "overview", "₹" to "upi-collection", "⇄" to "transactions",
                    "◎" to "localproof", "⚙" to "settings").forEach { (glyph, id) ->
                    Box(Modifier.padding(vertical = 6.dp).size(48.dp)
                        .background(if (selectedId == id) Color(0xFF1B3448) else Color.Transparent, RoundedCornerShape(15.dp))
                        .clickable { selectedId = id }, contentAlignment = Alignment.Center) {
                        Text(glyph, color = if (selectedId == id) Cyan else Soft, fontSize = 22.sp)
                    }
                }
                Spacer(Modifier.weight(1f))
                Text("NATIVE", color = Soft, fontSize = 9.sp)
            }
            Column(Modifier.weight(1f).fillMaxHeight().padding(horizontal = 18.dp)) {
                Spacer(Modifier.height(18.dp))
                Text("PAYNEX  /  PREMIUM WORKSPACE", color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.5.sp)
                Spacer(Modifier.height(8.dp))
                Text(selected.title, color = Color.White, fontSize = 26.sp, fontWeight = FontWeight.Bold)
                Text(selected.description, color = Soft, fontSize = 12.sp)
                Spacer(Modifier.height(16.dp))
                OutlinedTextField(value = query, onValueChange = { query = it }, modifier = Modifier.fillMaxWidth(),
                    placeholder = { Text("Search all 60 native modules…", color = Soft) }, singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Cyan, unfocusedBorderColor = Color(0xFF30445B),
                        focusedTextColor = Color.White, unfocusedTextColor = Color.White
                    ))
                Spacer(Modifier.height(10.dp))
                Text("MODULE CATEGORIES", color = Soft, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                androidx.compose.foundation.lazy.LazyRow(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    items(categories) { item ->
                        FilterChip(selected = category == item, onClick = { category = item },
                            label = { Text(item, fontSize = 11.sp) })
                    }
                }
                Spacer(Modifier.height(12.dp))
                if (selectedId == "overview") {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        MetricTile("MODULES", "60", Modifier.weight(1f))
                        MetricTile("CATEGORIES", PremiumModuleCatalog.categories.size.toString(), Modifier.weight(1f))
                        MetricTile("RENDERER", "NATIVE", Modifier.weight(1f))
                    }
                    Spacer(Modifier.height(12.dp))
                }
                if (selectedId != "overview") {
                    Card(colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(18.dp),
                        modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(16.dp)) {
                            Text(selected.category.uppercase(), color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                            Spacer(Modifier.height(8.dp))
                            Text(selected.description, color = Color.White, fontSize = 14.sp)
                            Spacer(Modifier.height(10.dp))
                            Text("Native module route: #/${selected.id}", color = Soft, fontSize = 11.sp)
                            Text("Data source mapping: ${selected.contentKind}" +
                                if (selected.sourceArgument.isNotBlank()) " · ${selected.sourceArgument}" else "",
                                color = Soft, fontSize = 10.sp)
                            if (selected.sourceArgument.startsWith("/api/admin/")) {
                                Spacer(Modifier.height(12.dp))
                                when {
                                    apiPanel.loading -> CircularProgressIndicator(color = Cyan, modifier = Modifier.size(22.dp))
                                    apiPanel.error.isNotBlank() -> Text(apiPanel.error, color = Color(0xFFFFB4AB), fontSize = 12.sp)
                                    apiPanel.data.isNotBlank() -> ApiJsonViewer(apiPanel.data)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                }
                Text(if (category == "All") "ALL MODULES  ·  ${visible.size}/60" else "$category  ·  ${visible.size}",
                    color = Soft, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(bottom = 28.dp)) {
                    items(visible, key = { it.id }) { module ->
                        Card(colors = CardDefaults.cardColors(containerColor =
                            if (module.id == selectedId) Color(0xFF1A3448) else Panel),
                            shape = RoundedCornerShape(15.dp), modifier = Modifier.fillMaxWidth().clickable { selectedId = module.id }) {
                            Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(38.dp).background(Color(0xFF20384D), RoundedCornerShape(12.dp)),
                                    contentAlignment = Alignment.Center) {
                                    Text(module.icon, color = Cyan, fontSize = 17.sp)
                                }
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(module.title, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                                    Text(module.category + "  ·  " + module.description, color = Soft, fontSize = 10.sp, maxLines = 2)
                                }
                                Text("›", color = Violet, fontSize = 24.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}


@Composable
private fun ApiJsonViewer(payload: String) {
    val obj = remember(payload) { runCatching { JSONObject(payload) }.getOrNull() }
    val array = remember(payload) { runCatching { JSONArray(payload) }.getOrNull() }
    if (obj != null) {
        val keys = remember(payload) { obj.keys().asSequence().toList() }
        Column(Modifier.fillMaxWidth().heightIn(max = 300.dp)) {
            Text("LIVE WORKER DATA  ·  ${keys.size} FIELDS", color = Cyan, fontSize = 9.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(6.dp))
            LazyColumn(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                items(keys) { key ->
                    val value = obj.opt(key)
                    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF0B1727)),
                        shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(9.dp)) {
                            Text(key.replace('_', ' ').uppercase(), color = Soft, fontSize = 9.sp, fontWeight = FontWeight.Bold)
                            Text(value?.toString() ?: "—", color = Color(0xFFD5E5F6), fontSize = 12.sp)
                        }
                    }
                }
            }
        }
    } else if (array != null) {
        Column(Modifier.fillMaxWidth().heightIn(max = 300.dp)) {
            Text("LIVE WORKER DATA  ·  ${array.length()} ROWS", color = Cyan, fontSize = 9.sp, fontWeight = FontWeight.Bold)
            LazyColumn(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                items(array.length()) { index ->
                    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF0B1727)),
                        shape = RoundedCornerShape(9.dp), modifier = Modifier.fillMaxWidth()) {
                        Text(array.opt(index).toString(), color = Color(0xFFD5E5F6), fontSize = 11.sp,
                            modifier = Modifier.padding(9.dp))
                    }
                }
            }
        }
    } else {
        Text(payload, color = Color(0xFFFFB4AB), fontSize = 11.sp)
    }
}

@Composable
private fun MetricTile(label: String, value: String, modifier: Modifier = Modifier) {
    Card(modifier, colors = CardDefaults.cardColors(containerColor = Panel), shape = RoundedCornerShape(15.dp)) {
        Column(Modifier.padding(12.dp)) {
            Text(label, color = Soft, fontSize = 9.sp, fontWeight = FontWeight.Bold)
            Text(value, color = Color.White, fontSize = 19.sp, fontWeight = FontWeight.Bold)
        }
    }
}
