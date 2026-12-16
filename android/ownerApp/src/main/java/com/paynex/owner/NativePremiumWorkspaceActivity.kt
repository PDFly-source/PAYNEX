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
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private val Ink = Color(0xFF09111F)
private val Panel = Color(0xFF121F32)
private val Cyan = Color(0xFF5DE1E6)
private val Violet = Color(0xFF9B8CFF)
private val Soft = Color(0xFFA8B8CC)
internal fun filterNativeReviewRecords(rows: JSONArray, query: String): List<JSONObject> {
    val normalized = query.trim()
    return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.filter { item ->
        if (normalized.isEmpty()) return@filter true
        val searchable = listOf(
            "id", "transaction_id", "merchant_id", "business_name", "provider",
            "reason_code", "flag_code", "severity", "status", "amount_minor", "currency"
        ).joinToString(" ") { item.optString(it) }
        searchable.contains(normalized, ignoreCase = true)
    }
}

internal fun premiumReviewQueueRoute(moduleId: String, baseRoute: String, status: String): String {
    if (moduleId !in setOf("reconciliation", "bank-reconciliation")) return baseRoute
    val safeStatus = status.takeIf { it in setOf("open", "investigating", "resolved", "ignored") } ?: "open"
    return "$baseRoute?status=$safeStatus"
}

internal fun premiumReviewActionPath(moduleId: String, recordId: String, action: String): String? {
    if (!recordId.matches(Regex("(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"))) return null
    return when (moduleId) {
        "reconciliation", "bank-reconciliation" ->
            if (action in setOf("investigate", "resolve", "ignore")) "/api/admin/reconciliation/$recordId/$action" else null
        "risk-fraud-rules", "fraud-queue" ->
            if (action in setOf("review", "dismiss")) "/api/admin/risk-flags/$recordId/$action" else null
        else -> null
    }
}

private data class ApiPanelState(val loading: Boolean = false, val data: String = "", val error: String = "")

class NativePremiumWorkspaceActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val workerBase = intent.getStringExtra("worker_base").orEmpty()
        val ownerToken = intent.getStringExtra("owner_access_token").orEmpty()
        val merchantApiKey = intent.getStringExtra("merchant_api_key").orEmpty()
        val ownerSessionStore = NativeOwnerSessionStore(this)
        setContent { PremiumWorkspace(workerBase = workerBase, ownerToken = ownerToken, merchantApiKey = merchantApiKey, ownerSessionStore = ownerSessionStore, onOpenLocalProof = { openLocalProofConsole() }) }
    }

    private fun openLocalProofConsole() {
        val workerBase = intent.getStringExtra("worker_base").orEmpty()
        val merchantKey = intent.getStringExtra("merchant_api_key").orEmpty()
        if (workerBase.isNotBlank() && merchantKey.isNotBlank()) {
            // Re-encrypt with LocalProof's own Android Keystore alias; never store the raw key.
            getSharedPreferences("localproof", MODE_PRIVATE).edit()
                .putString("base", workerBase)
                .putString("api_key_enc", com.paynex.localproof.SecretStore.encrypt(merchantKey))
                .apply()
        }
        startActivity(android.content.Intent(this, com.paynex.localproof.MainActivity::class.java))
    }
}


/** Refreshes the short-lived Owner access token using the encrypted, rotating refresh token. */
private suspend fun refreshNativeOwnerAccessToken(
    workerBase: String,
    fallbackAccessToken: String,
    sessionStore: NativeOwnerSessionStore,
    mutex: kotlinx.coroutines.sync.Mutex
): String = mutex.withLock {
    val refreshToken = sessionStore.refreshToken()
    if (refreshToken.isBlank()) {
        require(fallbackAccessToken.isNotBlank()) { "A verified Owner session is required. Sign in again." }
        return@withLock fallbackAccessToken
    }
    val session = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
        PaynexApi.publicRequest(
            workerBase,
            "/api/native/owner/refresh",
            "POST",
            JSONObject().put("refresh_token", refreshToken)
        )
    }
    val access = session.optString("access_token", "")
    val nextRefresh = session.optString("refresh_token", "")
    require(access.isNotBlank() && nextRefresh.isNotBlank()) { "Owner session refresh returned an invalid response." }
    sessionStore.saveRefreshToken(nextRefresh)
    access
}

@Composable
private fun PremiumWorkspace(workerBase: String, ownerToken: String, merchantApiKey: String, ownerSessionStore: NativeOwnerSessionStore, onOpenLocalProof: () -> Unit) {
    val refreshMutex = remember { kotlinx.coroutines.sync.Mutex() }
    var apiPanel by remember { mutableStateOf(ApiPanelState()) }
    var refreshCounter by remember { mutableIntStateOf(0) }
    var actionMessage by remember { mutableStateOf("") }
    var oneTimeApiKey by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    var selectedId by remember { mutableStateOf("overview") }
    var reviewStatus by remember { mutableStateOf("open") }
    var query by remember { mutableStateOf("") }
    var category by remember { mutableStateOf("All") }
    val selected = PremiumModuleCatalog.find(selectedId) ?: PremiumModuleCatalog.modules.first()
    val ownerSessionAvailable = ownerToken.isNotBlank() || ownerSessionStore.refreshToken().isNotBlank()
    LaunchedEffect(selectedId, workerBase, ownerToken, merchantApiKey, refreshCounter, reviewStatus, ownerSessionAvailable) {
        val baseRoute = PremiumModuleCatalog.find(selectedId)?.sourceArgument.orEmpty()
        val merchantRoute = NativeMerchantModuleRoutes.path(selectedId)
        // Never send a merchant key to an Owner route. Merchant-only sessions use
        // the exact /api/v1 path declared by the merchant route map.
        val route = if (ownerSessionAvailable) premiumReviewQueueRoute(selectedId, baseRoute, reviewStatus)
            else merchantRoute ?: baseRoute
        if (route.startsWith("/api/admin/") || merchantRoute != null) {
            apiPanel = ApiPanelState(loading = true)
            try {
                val response = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                    require(workerBase.startsWith("https://")) { "Connect to the PAYNEX Worker first." }
                    if (ownerSessionAvailable) {
                        // Owner sessions always use Owner-scoped endpoints, even for modules
                        // that also have merchant-key equivalents. Never require a merchant key
                        // to administer the Owner's own platform workspace.
                        val token = refreshNativeOwnerAccessToken(workerBase, ownerToken, ownerSessionStore, refreshMutex)
                        PaynexApi.ownerRequest(workerBase, route, token = token)
                    } else {
                        require(merchantRoute != null) { "This module is not available to a merchant-only session." }
                        require(merchantApiKey.isNotBlank()) { "This screen requires the merchant's own API key. No Owner/admin fallback is permitted." }
                        PaynexApi.request(workerBase, merchantRoute, key = merchantApiKey)
                    }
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
    // A merchant-key-only session must never browse Owner/Admin modules or their routes.
    // Owner sessions may see the complete catalog; merchant sessions see only modules
    // backed by the merchant-authenticated /api/v1 route map.
    val roleModules = nativeModulesForSession(ownerSessionAvailable)
    val categories = listOf("All") + roleModules.map { it.category }.distinct()
    LaunchedEffect(roleModules) {
        if (roleModules.none { it.id == selectedId }) {
            selectedId = roleModules.firstOrNull()?.id ?: "overview"
            category = "All"
        }
    }
    val visible = roleModules.filter {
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
                Text(roleModules.size.toString(), color = Violet, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(18.dp))
                val quickNav = listOf(
                    ("⌂" to if (ownerSessionAvailable) "overview" else "merchant-workspace"),
                    "₹" to "upi-collection",
                    "⇄" to "transactions",
                    "◎" to "localproof",
                    "⚙" to "settings"
                ).filter { (_, id) -> roleModules.any { it.id == id } }
                quickNav.forEach { (glyph, id) ->
                    Box(Modifier.padding(vertical = 6.dp).size(48.dp)
                        .background(if (selectedId == id) Color(0xFF1B3448) else Color.Transparent, RoundedCornerShape(15.dp))
                        .clickable { if (id == "localproof") onOpenLocalProof() else selectedId = id }, contentAlignment = Alignment.Center) {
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
                    Card(
                        colors = CardDefaults.cardColors(containerColor = Panel),
                        shape = RoundedCornerShape(18.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(16.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text("LIVE OWNER OVERVIEW", color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                                    Text("Authenticated Worker data", color = Soft, fontSize = 11.sp)
                                }
                                Text(
                                    "↻ REFRESH",
                                    color = Cyan,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.clickable { refreshCounter++ }.padding(8.dp)
                                )
                            }
                            Spacer(Modifier.height(10.dp))
                            when {
                                apiPanel.loading -> CircularProgressIndicator(color = Cyan, modifier = Modifier.size(22.dp))
                                apiPanel.error.isNotBlank() -> Text(apiPanel.error, color = Color(0xFFFFB4AB), fontSize = 12.sp)
                                apiPanel.data.isNotBlank() -> {
                                    OwnerAnalyticsPanel(apiPanel.data)
                                    Spacer(Modifier.height(8.dp))
                                    NativeRecordTable(apiPanel.data)
                                }
                                else -> Text("Connect with an Owner session to load live collections, transactions and platform health.", color = Soft, fontSize = 12.sp)
                            }
                        }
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
                            if (selected.sourceArgument.startsWith("/api/admin/") || NativeMerchantModuleRoutes.path(selectedId) != null) {
                                Spacer(Modifier.height(12.dp))
                                if (selectedId == "reports" && apiPanel.data.isNotBlank()) {
                                    OwnerAnalyticsPanel(apiPanel.data)
                                    Spacer(Modifier.height(12.dp))
                                }
                                when {
                                    apiPanel.loading -> CircularProgressIndicator(color = Cyan, modifier = Modifier.size(22.dp))
                                    apiPanel.error.isNotBlank() -> Text(apiPanel.error, color = Color(0xFFFFB4AB), fontSize = 12.sp)
                                    apiPanel.data.isNotBlank() -> {
                                        if (selectedId !in setOf("reconciliation", "bank-reconciliation", "risk-fraud-rules", "fraud-queue")) {
                                            NativeRecordTable(apiPanel.data)
                                            val merchantActionAllowed = NativeMerchantModuleRoutes.path(selectedId) != null &&
                                                merchantApiKey.isNotBlank() &&
                                                (!ownerSessionAvailable || selectedId in setOf(
                                                    "upi-collection", "qr-upi-intent", "payment-links", "orders",
                                                    "transactions", "payment-verification", "collection-config",
                                                    "merchant-profile", "merchant-payment-methods", "refund-workflows",
                                                    "api-management", "developer-workspace", "webhook-management",
                                                    "webhook-delivery", "billing-subscriptions", "reports", "tax-insights",
                                                    "payment-recovery"
                                                ))
                                            if (merchantActionAllowed) {
                                                MerchantModuleActions(selectedId) { actionPath, actionMethod, payload ->
                                                    scope.launch {
                                                        actionMessage = "Sending merchant-scoped request…"
                                                        try {
                                                            val result = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                                                PaynexApi.request(workerBase, actionPath, actionMethod, merchantApiKey, payload)
                                                            }
                                                            if (selectedId in setOf("api-management", "developer-workspace") &&
                                                                actionPath == "/api/v1/api-keys") {
                                                                oneTimeApiKey = result.optString("api_key")
                                                                actionMessage = if (oneTimeApiKey.isNotBlank())
                                                                    "API key created. Reveal and copy it now; it cannot be retrieved again."
                                                                else "API key request completed without a key in the response."
                                                            } else {
                                                                actionMessage = "Request completed successfully."
                                                            }
                                                            refreshCounter++
                                                        } catch (error: Exception) {
                                                            actionMessage = error.message ?: "Merchant action failed."
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                        if (selectedId in setOf("reconciliation", "bank-reconciliation", "risk-fraud-rules", "fraud-queue")) {
                                            NativeReviewQueue(selectedId, apiPanel.data, reviewStatus, { reviewStatus = it }) { actionPath, payload ->
                                                scope.launch {
                                                    actionMessage = "Recording audited review…"
                                                    try {
                                                        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                                            val token = refreshNativeOwnerAccessToken(workerBase, ownerToken, ownerSessionStore, refreshMutex)
                                                            PaynexApi.ownerRequest(workerBase, actionPath, method = "POST", token = token, body = payload)
                                                        }
                                                        actionMessage = "Review action recorded. Refreshing queue."
                                                        refreshCounter++
                                                    } catch (error: Exception) {
                                                        actionMessage = error.message ?: "Review action failed."
                                                    }
                                                }
                                            }
                                        }
                                        if (NativeMerchantModuleRoutes.path(selectedId) == null) PremiumCrudActions(selectedId, apiPanel.data) { actionPath, actionMethod, payload ->
                                            scope.launch {
                                                actionMessage = "Updating securely…"
                                                try {
                                                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                                        val token = refreshNativeOwnerAccessToken(workerBase, ownerToken, ownerSessionStore, refreshMutex)
                                                        PaynexApi.ownerRequest(workerBase, actionPath, method = actionMethod, token = token, body = payload)
                                                    }
                                                    actionMessage = "Updated successfully. Data is refreshing."
                                                    refreshCounter++
                                                } catch (error: Exception) {
                                                    actionMessage = error.message ?: "Update failed."
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            if (selected.sourceArgument.isBlank() || !selected.sourceArgument.startsWith("/api/admin/")) {
                                Spacer(Modifier.height(14.dp))
                                ModuleCapabilityNotice(selectedId, selected.sourceArgument)
                                if (selectedId == "backup-restore") {
                                    Spacer(Modifier.height(10.dp))
                                    BackupOperatorPanel()
                                }
                            }
                            if (ownerSessionAvailable && selectedId in setOf("products-services", "customers", "discounts", "support-inbox", "merchant-integrations", "loyalty-rewards")) {
                                Spacer(Modifier.height(16.dp))
                                ModuleCreateForm(selectedId) { payload ->
                                    scope.launch {
                                        actionMessage = "Submitting securely…"
                                        try {
                                            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                                                require(workerBase.startsWith("https://")) { "Connect to the PAYNEX Worker first." }
                                                require(ownerToken.isNotBlank()) { "A verified Owner session is required." }
                                                val token = refreshNativeOwnerAccessToken(workerBase, ownerToken, ownerSessionStore, refreshMutex)
                                                PaynexApi.ownerRequest(workerBase, selected.sourceArgument, method = "POST", token = token, body = payload)
                                            }
                                            actionMessage = "Created successfully. Data is refreshing."
                                            refreshCounter++
                                        } catch (error: Exception) {
                                            actionMessage = error.message ?: "Create request failed."
                                        }
                                    }
                                }
                                if (actionMessage.isNotBlank()) Text(actionMessage, color = if (actionMessage.contains("success", true)) Cyan else Color(0xFFFFB4AB), fontSize = 11.sp)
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
                            shape = RoundedCornerShape(15.dp), modifier = Modifier.fillMaxWidth().clickable { if (module.id == "localproof") onOpenLocalProof() else selectedId = module.id }) {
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
        if (oneTimeApiKey.isNotBlank()) {
            val clipboard = androidx.compose.ui.platform.LocalClipboardManager.current
            AlertDialog(
                onDismissRequest = { oneTimeApiKey = "" },
                title = { Text("New merchant API key") },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("This secret is displayed once. Copy it now and store it in your password manager.")
                        Text(oneTimeApiKey, color = Cyan, fontWeight = FontWeight.Bold)
                    }
                },
                confirmButton = {
                    TextButton(onClick = {
                        clipboard.setText(androidx.compose.ui.text.AnnotatedString(oneTimeApiKey))
                        oneTimeApiKey = ""
                        actionMessage = "API key copied. It will not be shown again."
                    }) { Text("Copy & close") }
                },
                dismissButton = {
                    TextButton(onClick = { oneTimeApiKey = "" }) { Text("Close without copying") }
                }
            )
        }
    }
}



@Composable
private fun ModuleCreateForm(moduleId: String, onSubmit: (JSONObject) -> Unit) {
    var merchantId by remember(moduleId) { mutableStateOf("") }
    var primary by remember(moduleId) { mutableStateOf("") }
    var secondary by remember(moduleId) { mutableStateOf("") }
    var third by remember(moduleId) { mutableStateOf("") }
    var fourth by remember(moduleId) { mutableStateOf("") }
    var fifth by remember(moduleId) { mutableStateOf("") }
    val heading = when (moduleId) {
        "products-services" -> "Create product or service"
        "customers" -> "Add customer"
        "discounts" -> "Create discount"
        "support-inbox" -> "Open support ticket"
        "merchant-integrations" -> "Register integration"
        else -> "Adjust loyalty points"
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(heading.uppercase(), color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        Text("Merchant ID is required. Requests use the authenticated Owner API.", color = Soft, fontSize = 10.sp)
        OutlinedTextField(merchantId, { merchantId = it }, Modifier.fillMaxWidth(), label = { Text("Merchant ID") }, singleLine = true)
        when (moduleId) {
            "products-services" -> {
                OutlinedTextField(primary, { primary = it }, Modifier.fillMaxWidth(), label = { Text("Title") }, singleLine = true)
                OutlinedTextField(secondary.ifBlank { "product" }, { secondary = it }, Modifier.fillMaxWidth(), label = { Text("Kind") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Amount in minor units") }, singleLine = true)
                OutlinedTextField(fourth, { fourth = it }, Modifier.fillMaxWidth(), label = { Text("Duration days (optional)") }, singleLine = true)
            }
            "customers" -> {
                OutlinedTextField(primary, { primary = it }, Modifier.fillMaxWidth(), label = { Text("Customer reference") }, singleLine = true)
                OutlinedTextField(secondary, { secondary = it }, Modifier.fillMaxWidth(), label = { Text("Display name") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Email (optional)") }, singleLine = true)
                OutlinedTextField(fourth, { fourth = it }, Modifier.fillMaxWidth(), label = { Text("Phone (optional)") }, singleLine = true)
            }
            "discounts" -> {
                OutlinedTextField(primary, { primary = it }, Modifier.fillMaxWidth(), label = { Text("Coupon code") }, singleLine = true)
                OutlinedTextField(secondary.ifBlank { "percent" }, { secondary = it }, Modifier.fillMaxWidth(), label = { Text("Kind: percent or fixed") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Value") }, singleLine = true)
                OutlinedTextField(fourth, { fourth = it }, Modifier.fillMaxWidth(), label = { Text("Minimum order amount in minor units (optional)") }, singleLine = true)
                OutlinedTextField(fifth, { fifth = it }, Modifier.fillMaxWidth(), label = { Text("Maximum redemptions (0 = unlimited)") }, singleLine = true)
            }
            "support-inbox" -> {
                OutlinedTextField(primary, { primary = it }, Modifier.fillMaxWidth(), label = { Text("Subject") }, singleLine = true)
                OutlinedTextField(secondary, { secondary = it }, Modifier.fillMaxWidth(), label = { Text("Opening message") }, minLines = 3)
                OutlinedTextField(third.ifBlank { "normal" }, { third = it }, Modifier.fillMaxWidth(), label = { Text("Priority") }, singleLine = true)
            }
            "merchant-integrations" -> {
                OutlinedTextField(primary, { primary = it }, Modifier.fillMaxWidth(), label = { Text("Integration label") }, singleLine = true)
                OutlinedTextField(secondary.ifBlank { "custom" }, { secondary = it }, Modifier.fillMaxWidth(), label = { Text("Kind: webhook, erp, accounting, crm, analytics, messaging, custom") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("HTTPS endpoint hint (optional)") }, singleLine = true)
            }
            else -> {
                OutlinedTextField(primary, { primary = it }, Modifier.fillMaxWidth(), label = { Text("Customer reference") }, singleLine = true)
                OutlinedTextField(secondary, { secondary = it }, Modifier.fillMaxWidth(), label = { Text("Points change (+/- integer)") }, singleLine = true)
                OutlinedTextField(third, { third = it }, Modifier.fillMaxWidth(), label = { Text("Reason") }, minLines = 2)
            }
        }
        Button(onClick = {
            val body = JSONObject().put("merchant_id", merchantId.trim())
            when (moduleId) {
                "products-services" -> {
                    val kind = secondary.ifBlank { "product" }.trim()
                    body.put("title", primary.trim()).put("kind", kind)
                    body.put("amount_minor", third.trim().toLongOrNull() ?: 0)
                    if (kind == "subscription" || kind == "membership") {
                        body.put("duration_days", fourth.trim().toIntOrNull() ?: 0)
                    }
                }
                "customers" -> {
                    body.put("customer_ref", primary.trim()).put("display_name", secondary.trim())
                    if (third.isNotBlank()) body.put("email", third.trim())
                    if (fourth.isNotBlank()) body.put("phone", fourth.trim())
                }
                "discounts" -> {
                    body.put("code", primary.trim()).put("kind", secondary.ifBlank { "percent" }.trim())
                    body.put("value", third.trim().toIntOrNull() ?: 0)
                    if (fourth.isNotBlank()) body.put("min_amount_minor", fourth.trim().toLongOrNull() ?: -1L)
                    if (fifth.isNotBlank()) body.put("max_redemptions", fifth.trim().toLongOrNull() ?: -1L)
                }
                "support-inbox" -> {
                    body.put("subject", primary.trim()).put("message", secondary.trim())
                    body.put("priority", third.ifBlank { "normal" }.trim())
                }
                "merchant-integrations" -> {
                    body.put("label", primary.trim()).put("kind", secondary.ifBlank { "custom" }.trim())
                    if (third.isNotBlank()) body.put("endpoint_hint", third.trim())
                }
                else -> {
                    body.put("customer_ref", primary.trim())
                    body.put("delta_points", secondary.trim().toIntOrNull() ?: 0)
                    body.put("reason", third.trim())
                }
            }
            onSubmit(body)
        }, enabled = NativePremiumFormValidation.isValid(moduleId, merchantId, primary, secondary, third, fourth, fifth),
            colors = ButtonDefaults.buttonColors(containerColor = Cyan, contentColor = Ink),
            modifier = Modifier.fillMaxWidth()) {
            Text("Create securely")
        }
    }
}


/**
 * Honest capability notice for modules that have no owner-scoped Worker endpoint.
 *
 * These screens intentionally show no records, counters or sample values: an empty
 * panel with a clear reason is truthful, a fabricated one is not. Every line names
 * the capability that would have to exist before the module can show real data.
 */
@Composable
private fun ModuleCapabilityNotice(moduleId: String, sourceArgument: String) {
    // Only routes with no owner-scoped backend capability reach this notice. Every other
    // module renders live Worker data.
    val capability = when (moduleId) {
        "backup-restore" -> "A D1 backup artefact endpoint and an owner-approved restore procedure. Backup and restore are operator actions (docs/ROLLBACK-RUNBOOK-v1.0.0.md), not an in-app capability, and the app will not pretend to run them."
        else -> "An owner-scoped Worker endpoint for this module."
    }
    val mappedTo = sourceArgument.ifBlank { "no API route mapped" }
    Card(
        colors = CardDefaults.cardColors(containerColor = Color(0xFF2A1B12)),
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("CAPABILITY NOT AVAILABLE YET", color = Color(0xFFFFB4AB), fontSize = 10.sp, fontWeight = FontWeight.Bold)
            Text("No data is shown for this module because the backend cannot supply it yet.",
                color = Color(0xFFFFD8D2), fontSize = 12.sp)
            Text("Current mapping: $mappedTo", color = Soft, fontSize = 10.sp)
            Text("Required: $capability", color = Soft, fontSize = 10.sp)
            Text("This screen never shows sample metrics, fake records or invented payment state.",
                color = Soft, fontSize = 10.sp)
        }
    }
}


/**
 * Native renderer for owner API payloads. Lists are shown as real record cards with a
 * working search filter; scalar payloads are shown as key/value rows. Nothing is
 * synthesised: if the payload is empty the screen says so.
 */

@Composable
private fun BackupOperatorPanel() {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF2A1D0B)), shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("OPERATOR-MANAGED  ·  NO IN-APP RESTORE", color = Color(0xFFFFC46B), fontSize = 10.sp, fontWeight = FontWeight.Bold)
            Text(
                "PAYNEX never exposes backup files, database credentials or restore tokens through the API, and this screen cannot restore data. The dataset sizes below are read live so an operator can judge export scope.",
                color = Soft, fontSize = 11.sp
            )
            listOf(
                "1. Create the D1 export from the operator workstation before any migration or deploy.",
                "2. Verify the export opens and contains the expected tables before calling it a backup.",
                "3. Restore only with owner approval, into staging first, following the rollback runbook."
            ).forEach { Text(it, color = Soft, fontSize = 11.sp) }
            Text("Runbook: docs/ROLLBACK-RUNBOOK-v1.0.0.md", color = Cyan, fontSize = 10.sp)
        }
    }
}

@Composable
private fun NativeRecordTable(payload: String) {
    val parsed = remember(payload) { runCatching { JSONObject(payload) }.getOrNull() }
    if (parsed == null) {
        ApiJsonViewer(payload)
        return
    }
    val arrayKey = remember(parsed) {
        parsed.keys().asSequence().firstOrNull { parsed.opt(it) is JSONArray }
    }
    val scalars = remember(parsed) {
        parsed.keys().asSequence().filter { key ->
            val value = parsed.opt(key)
            value !is JSONArray && value !is JSONObject
        }.map { it to parsed.optString(it) }.filter { it.second.isNotBlank() }.toList()
    }
    var query by remember(payload) { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (scalars.isNotEmpty()) {
            Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF16233A)), shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("SUMMARY", color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                    scalars.take(8).forEach { (key, value) ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(key.replace('_', ' '), color = Soft, fontSize = 11.sp)
                            Text(value, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
        val rows = remember(parsed, arrayKey) {
            if (arrayKey == null) JSONArray() else parsed.optJSONArray(arrayKey) ?: JSONArray()
        }
        if (arrayKey != null) {
            val filtered = remember(rows, query) { filterPremiumRecords(rows, query) }
            Text(
                "${arrayKey.uppercase().replace('_', ' ')}  ·  ${filtered.size}/${rows.length()} RECORDS",
                color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold
            )
            if (rows.length() > 0) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Search records") },
                    singleLine = true
                )
            }
            if (filtered.isEmpty()) {
                Text(
                    if (rows.length() == 0) "No records yet. Nothing has been created for this module." else "No records match that search.",
                    color = Soft, fontSize = 12.sp
                )
            }
            filtered.take(25).forEach { record ->
                Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF16233A)), shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        record.keys().asSequence().take(6).forEach { key ->
                            val value = record.opt(key)
                            if (value != null && value !is JSONArray && value !is JSONObject) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(key.replace('_', ' '), color = Soft, fontSize = 11.sp, modifier = Modifier.weight(1f))
                                    Text(value.toString().take(42), color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                    }
                }
            }
            if (filtered.size > 25) {
                Text("Showing the first 25 of ${filtered.size} records.", color = Soft, fontSize = 10.sp)
            }
        } else if (scalars.isEmpty()) {
            ApiJsonViewer(payload)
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
private fun NativeReviewQueue(
    moduleId: String,
    payload: String,
    reviewStatus: String,
    onStatusChange: (String) -> Unit,
    onAction: (String, JSONObject) -> Unit
) {
    val isRisk = moduleId in setOf("risk-fraud-rules", "fraud-queue")
    val rows = remember(payload, isRisk) {
        runCatching {
            val obj = JSONObject(payload)
            obj.optJSONArray(if (isRisk) "flags" else "cases") ?: JSONArray()
        }.getOrElse { JSONArray() }
    }
    var search by remember(moduleId) { mutableStateOf("") }
    val filtered = remember(rows, search) { filterNativeReviewRecords(rows, search) }
    Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
        Text(
            if (isRisk) "OPEN RISK REVIEW · ${filtered.size}/${rows.length()}" else "RECONCILIATION CASES · ${filtered.size}/${rows.length()}",
            color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold
        )
        OutlinedTextField(
            value = search, onValueChange = { search = it }, modifier = Modifier.fillMaxWidth(),
            label = { Text("Search transaction, merchant, reason or status") }, singleLine = true
        )
        if (!isRisk) {
            Text("CASE STATUS", color = Soft, fontSize = 9.sp, fontWeight = FontWeight.Bold)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("open", "investigating", "resolved", "ignored").forEach { state ->
                    FilterChip(selected = reviewStatus == state, onClick = { onStatusChange(state) }, label = { Text(state.replaceFirstChar { it.uppercase() }, fontSize = 10.sp) })
                }
            }
        }
        if (filtered.isEmpty()) {
            Text("No matching open records returned by the API.", color = Soft, fontSize = 11.sp)
        }
        filtered.forEach { item ->
            val id = item.optString("id")
            if (id.isNotBlank()) {
                var note by remember(id) { mutableStateOf("") }
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF0B1727)),
                    shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            if (isRisk) item.optString("flag_code", "Risk flag") else item.optString("business_name", "Merchant case"),
                            color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold
                        )
                        val amount = item.optLong("amount_minor", -1L)
                        val amountText = if (!isRisk && amount >= 0L) {
                            " · " + item.optString("currency", "") + " " + "%.2f".format(java.util.Locale.US, amount / 100.0)
                        } else ""
                        Text(
                            "Transaction: ${item.optString("transaction_id", "—")}\n" +
                                "Reason: ${item.optString(if (isRisk) "severity" else "reason_code", "—")} · Status: ${item.optString("status", "open")}" + amountText,
                            color = Soft, fontSize = 10.sp
                        )
                        OutlinedTextField(
                            value = note, onValueChange = { note = it.take(500) },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Required audit note") }, minLines = 2
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                            if (isRisk) {
                                OutlinedButton(
                                    onClick = { premiumReviewActionPath(moduleId, id, "review")?.let { onAction(it, JSONObject().put("note", note.trim())) } },
                                    enabled = note.isNotBlank(), modifier = Modifier.weight(1f)
                                ) { Text("Mark reviewed") }
                                OutlinedButton(
                                    onClick = { premiumReviewActionPath(moduleId, id, "dismiss")?.let { onAction(it, JSONObject().put("note", note.trim())) } },
                                    enabled = note.isNotBlank(), modifier = Modifier.weight(1f)
                                ) { Text("Dismiss") }
                            } else {
                                OutlinedButton(
                                    onClick = { premiumReviewActionPath(moduleId, id, "investigate")?.let { onAction(it, JSONObject().put("note", note.trim())) } },
                                    enabled = note.isNotBlank(), modifier = Modifier.weight(1f)
                                ) { Text("Investigate") }
                                OutlinedButton(
                                    onClick = { premiumReviewActionPath(moduleId, id, "resolve")?.let { onAction(it, JSONObject().put("note", note.trim())) } },
                                    enabled = note.isNotBlank(), modifier = Modifier.weight(1f)
                                ) { Text("Resolve") }
                                OutlinedButton(
                                    onClick = { premiumReviewActionPath(moduleId, id, "ignore")?.let { onAction(it, JSONObject().put("note", note.trim())) } },
                                    enabled = note.isNotBlank(), modifier = Modifier.weight(1f)
                                ) { Text("Ignore") }
                            }
                        }
                    }
                }
            }
        }
        Text(
            "Actions require a written audit note and use existing Owner admin endpoints. They do not verify bank settlement or mark a payment paid.",
            color = Soft, fontSize = 9.sp
        )
    }
}

@Composable
private fun PremiumCrudActions(
    moduleId: String,
    payload: String,
    onAction: (String, String, JSONObject) -> Unit
) {
    val resourceKey = when (moduleId) {
        "products-services" -> "products"
        "customers" -> "customers"
        "discounts" -> "discounts"
        "support-inbox", "issues-support" -> "tickets"
        "merchant-integrations" -> "integrations"
        "webhook-management", "webhook-delivery" -> "endpoints"
        "localproof", "device-fleet", "device-security" -> "devices"
        else -> ""
    }
    if (resourceKey.isBlank()) return
    val rows = remember(payload, resourceKey) {
        runCatching { JSONObject(payload).optJSONArray(resourceKey) ?: JSONArray() }.getOrElse { JSONArray() }
    }
    var recordQuery by remember(moduleId) { mutableStateOf("") }
    val filteredRows = remember(rows, recordQuery) { filterPremiumRecords(rows, recordQuery) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("RECORD ACTIONS  ·  ${filteredRows.size}/${rows.length()} ITEMS", color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        if (rows.length() > 0) {
            OutlinedTextField(
                value = recordQuery,
                onValueChange = { recordQuery = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Filter records by name, ID or status") },
                singleLine = true
            )
        }
        if (filteredRows.isEmpty()) {
            Text(if (rows.length() == 0) "No records returned by the API." else "No records match this filter.",
                color = Soft, fontSize = 11.sp)
        }
        for (item in filteredRows) {
            val id = item.optString("id")
            if (id.isBlank()) continue
            val status = item.optString("status", "unknown")
            val title = when (moduleId) {
                "products-services" -> item.optString("title", item.optString("kind", "Product"))
                "customers" -> item.optString("display_name").ifBlank { item.optString("customer_ref", "Customer") }
                "discounts" -> item.optString("code", "Discount")
                "merchant-integrations" -> item.optString("label", item.optString("kind", "Integration"))
                "webhook-management", "webhook-delivery" -> item.optString("url", "Webhook endpoint")
                "localproof", "device-fleet", "device-security" -> item.optString("label", "LocalProof device")
                else -> item.optString("subject", "Support ticket")
            }
            val nextStatus = when (moduleId) {
                "support-inbox", "issues-support" -> when (status) {
                    "open" -> "pending"
                    "pending" -> "resolved"
                    "resolved" -> "closed"
                    else -> "open"
                }
                "customers" -> if (status == "active") "archived" else "active"
                else -> if (status == "active") "disabled" else "active"
            }
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF0B1727)),
                shape = RoundedCornerShape(12.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    Text("Status: $status  ·  ID: ${id.take(8)}…", color = Soft, fontSize = 10.sp)
                    if (moduleId == "support-inbox" || moduleId == "issues-support") {
                        var reply by remember(id) { mutableStateOf("") }
                        OutlinedTextField(
                            value = reply,
                            onValueChange = { reply = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Reply to ticket") },
                            minLines = 2
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = {
                                    onAction(
                                        "/api/admin/premium/support/tickets/$id",
                                        "PATCH",
                                        JSONObject().put("status", nextStatus)
                                    )
                                },
                                modifier = Modifier.weight(1f)
                            ) { Text("Set $nextStatus") }
                            Button(
                                onClick = {
                                    if (reply.isNotBlank()) {
                                        onAction(
                                            "/api/admin/premium/support/tickets/$id",
                                            "POST",
                                            JSONObject().put("message", reply.trim())
                                        )
                                        reply = ""
                                    }
                                },
                                enabled = reply.isNotBlank(),
                                modifier = Modifier.weight(1f)
                            ) { Text("Send reply") }
                        }
                    } else if (moduleId == "customers") {
                        var displayName by remember(id) { mutableStateOf(item.optString("display_name")) }
                        var phone by remember(id) { mutableStateOf(item.optString("phone")) }
                        var notes by remember(id) { mutableStateOf("") }
                        OutlinedTextField(
                            value = displayName,
                            onValueChange = { displayName = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Display name") },
                            singleLine = true
                        )
                        OutlinedTextField(
                            value = phone,
                            onValueChange = { phone = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Phone") },
                            singleLine = true
                        )
                        OutlinedTextField(
                            value = notes,
                            onValueChange = { notes = it },
                            modifier = Modifier.fillMaxWidth(),
                            label = { Text("Internal notes") },
                            minLines = 2
                        )
                        Button(
                            onClick = {
                                val body = JSONObject()
                                if (displayName.isNotBlank()) body.put("display_name", displayName.trim())
                                if (phone.isNotBlank()) body.put("phone", phone.trim())
                                if (notes.isNotBlank()) body.put("notes", notes.trim())
                                onAction("/api/admin/premium/customers/$id", "PATCH", body)
                            },
                            enabled = displayName.isNotBlank() || phone.isNotBlank() || notes.isNotBlank(),
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Save customer changes") }
                        OutlinedButton(
                            onClick = {
                                val next = if (status == "active") "archived" else "active"
                                onAction("/api/admin/premium/customers/$id", "PATCH", JSONObject().put("status", next))
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text(if (status == "active") "Archive customer" else "Activate customer") }
                    } else if (moduleId == "merchant-integrations") {
                        OutlinedButton(
                            onClick = {
                                val next = if (status == "active") "inactive" else "active"
                                onAction("/api/admin/premium/integrations/$id", "PATCH", JSONObject().put("status", next))
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text(if (status == "active") "Deactivate integration" else "Activate integration") }
                    } else if (moduleId == "webhook-management" || moduleId == "webhook-delivery") {
                        OutlinedButton(
                            onClick = {
                                val currentlyEnabled = item.optBoolean("enabled", false) || item.optInt("enabled", 0) == 1
                                val enabled = !currentlyEnabled
                                onAction("/api/admin/premium/webhooks/$id", "PATCH", JSONObject().put("enabled", enabled))
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text(if (item.optBoolean("enabled", false) || item.optInt("enabled", 0) == 1) "Disable endpoint" else "Enable endpoint") }
                    } else if (moduleId == "localproof" || moduleId == "device-fleet" || moduleId == "device-security") {
                        OutlinedButton(
                            onClick = {
                                onAction("/api/admin/premium/devices/$id/revoke", "POST", JSONObject().put("confirm", "REVOKE"))
                            },
                            enabled = status != "revoked",
                            modifier = Modifier.fillMaxWidth()
                        ) { Text(if (status == "revoked") "Device revoked" else "Revoke device") }
                    } else {
                        val resource = if (moduleId == "products-services") "products" else "discounts"
                        OutlinedButton(
                            onClick = {
                                onAction(
                                    "/api/admin/premium/$resource/$id",
                                    "PATCH",
                                    JSONObject().put("status", nextStatus)
                                )
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) { Text("Set status: $nextStatus") }
                    }
                }
            }
        }
    }
}

@Composable
private fun OwnerAnalyticsPanel(rawJson: String) {
    val counts = remember(rawJson) {
        runCatching { JSONObject(rawJson).optJSONObject("counts") }.getOrNull()
    }
    // A missing API field is unknown, not zero. Never manufacture a metric value.
    val metrics = listOf(
        "Active merchants" to analyticsCount(counts, "merchants_active"),
        "Pending merchants" to analyticsCount(counts, "merchants_pending"),
        "Transactions" to analyticsCount(counts, "transactions_total"),
        "Open risk flags" to analyticsCount(counts, "risk_flags_open"),
        "Open reconciliation" to analyticsCount(counts, "reconciliation_open"),
        "Pending refunds" to analyticsCount(counts, "refunds_pending")
    )
    val maxValue = (metrics.mapNotNull { it.second }.maxOrNull() ?: 1L).coerceAtLeast(1L)
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("LIVE OPERATIONAL METRICS", color = Cyan, fontSize = 10.sp, fontWeight = FontWeight.Bold)
        metrics.forEach { (label, value) ->
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(label, color = Soft, fontSize = 11.sp)
                    Text(value?.toString() ?: "—", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                }
                if (value != null) {
                    Box(Modifier.fillMaxWidth().height(7.dp).background(Color(0xFF26394D), RoundedCornerShape(8.dp))) {
                        Box(Modifier.fillMaxWidth((value.toFloat() / maxValue.toFloat()).coerceIn(0f, 1f)).height(7.dp)
                            .background(Brush.horizontalGradient(listOf(Cyan, Violet)), RoundedCornerShape(8.dp)))
                    }
                } else {
                    Text("Not returned by the API", color = Soft, fontSize = 9.sp)
                }
            }
        }
        Text("Counts are live API values. Missing fields stay unavailable; these are not bank-confirmed payment totals.", color = Soft, fontSize = 9.sp)
    }
}

internal fun analyticsCount(counts: JSONObject?, key: String): Long? {
    if (counts == null || !counts.has(key) || counts.isNull(key)) return null
    val raw = counts.opt(key)
    if (raw !is Number) return null
    // Counts are integer quantities. Reject fractional, non-finite and out-of-range
    // numeric values instead of truncating them into a plausible-looking count.
    val numeric = raw.toDouble()
    if (!numeric.isFinite() || numeric < 0.0 || numeric % 1.0 != 0.0 || numeric > Long.MAX_VALUE.toDouble()) return null
    return raw.toString().toLongOrNull()?.takeIf { it >= 0L }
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


/** Shared deterministic filter used by the native CRUD list and unit tests. */
internal fun filterPremiumRecords(rows: JSONArray, query: String): List<JSONObject> {
    val normalized = query.trim()
    return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }.filter { item ->
        if (normalized.isEmpty()) return@filter true
        val searchable = listOf(
            "id", "merchant_id", "title", "kind", "display_name", "customer_ref",
            "requester_ref", "email", "phone", "code", "subject", "channel",
            "priority", "label", "url", "status", "created_at", "updated_at",
            "amount_minor", "message_count"
        ).joinToString(" ") { item.optString(it) }
        searchable.contains(normalized, ignoreCase = true)
    }
}
