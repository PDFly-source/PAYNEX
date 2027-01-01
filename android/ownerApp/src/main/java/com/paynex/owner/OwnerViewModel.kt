package com.paynex.owner

import android.app.Application
import android.content.Context
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

sealed class AppRoute {
    data object Splash : AppRoute()
    data object Login : AppRoute()
    data object FirstRunSetup : AppRoute()
    data object Main : AppRoute()
}

data class OwnerProfileUi(
    val configured: Boolean = false,
    val ownerEmail: String = "",
    val upiId: String = OwnerCore.DEFAULT_UPI_ID,
    val payeeName: String = OwnerCore.DEFAULT_PAYEE_NAME,
    val collectionEnabled: Boolean = false
)

data class OrderUi(
    val id: String,
    val reference: String,
    val payableAmountMinor: Long,
    val status: String,
    val note: String,
    val upiIntent: String,
    val utrMasked: String,
    val createdAt: String,
    val expiresAt: String,
    val observedAt: String,
    val confirmedAt: String,
    val rejectionReason: String,
    val customerName: String = ""
)

data class TimeseriesPoint(val day: String, val totalMinor: Long, val count: Int)

data class DashboardUi(
    val confirmedTodayMinor: Long = 0L,
    val confirmedTodayCount: Int = 0,
    val confirmedMonthMinor: Long = 0L,
    val confirmedMonthCount: Int = 0,
    val pendingMinor: Long = 0L,
    val pendingCount: Int = 0,
    val observedReviewMinor: Long = 0L,
    val observedReviewCount: Int = 0,
    val computedAt: String = "",
    val recentOrders: List<OrderUi> = emptyList(),
    val chartPoints: List<TimeseriesPoint> = emptyList()
)

data class LedgerEntryUi(
    val id: String,
    val orderId: String,
    val amountMinor: Long,
    val direction: String,
    val attestedBy: String,
    val note: String,
    val createdAt: String
)

data class PaymentLinkUi(
    val id: String,
    val token: String,
    val amountMinor: Long,
    val label: String,
    val enabled: Boolean,
    val uses: Int,
    val maxUses: Int
)

data class GatewayAppUi(
    val id: String,
    val name: String,
    val allowedOrigins: List<String>,
    val returnUrls: List<String>,
    val createdAt: String
)

data class GatewayKeyUi(
    val id: String,
    val kind: String,
    val mode: String,
    val prefix: String,
    val last4: String,
    val createdAt: String,
    val status: String = "",
    val revokedAt: String = ""
) {
    val isRevoked: Boolean
        get() = revokedAt.isNotBlank() || status.equals("revoked", ignoreCase = true) ||
            status.equals("disabled", ignoreCase = true)
}

data class GatewayWebhookUi(
    val id: String,
    val mode: String,
    val url: String,
    val enabled: Boolean
)

/** A key/secret value the server returns exactly once; cleared on dismiss. */
data class GatewaySecretReveal(
    val title: String,
    val value: String,
    val isSecret: Boolean
)

data class GatewayUiState(
    val apps: List<GatewayAppUi> = emptyList(),
    val selectedAppId: String = "",
    val keys: List<GatewayKeyUi> = emptyList(),
    val webhooks: List<GatewayWebhookUi> = emptyList(),
    val mode: String = "test",
    val loading: Boolean = false,
    val actionLoading: Boolean = false,
    val loaded: Boolean = false,
    val error: String? = null,
    val oneTimeSecret: GatewaySecretReveal? = null
) {
    val selectedApp: GatewayAppUi? get() = apps.firstOrNull { it.id == selectedAppId }
}

data class OwnerUiState(
    val route: AppRoute = AppRoute.Splash,
    val darkTheme: Boolean = true,
    val baseUrl: String = OwnerCore.DEFAULT_STAGING_BASE,
    val ownerEmail: String = "",
    val authMethod: String = "",
    val googleClientId: String = "",
    val loading: Boolean = false,
    val errorMessage: String? = null,
    val infoMessage: String? = null,
    val profile: OwnerProfileUi = OwnerProfileUi(),
    val dashboard: DashboardUi = DashboardUi(),
    val orders: List<OrderUi> = emptyList(),
    val orderFilter: String = "all",
    val activeCollectOrder: OrderUi? = null,
    val activeCollectLinkUrl: String? = null,
    val selectedOrder: OrderUi? = null,
    val ledgerEntries: List<LedgerEntryUi> = emptyList(),
    val ledgerNetMinor: Long = 0L,
    val paymentLinks: List<PaymentLinkUi> = emptyList(),
    val gateway: GatewayUiState = GatewayUiState()
)

class OwnerViewModel(application: Application) : AndroidViewModel(application) {
    private val prefs = application.getSharedPreferences("paynex_owner_prefs", Context.MODE_PRIVATE)
    private val sessionStore = NativeOwnerSessionStore(application)

    private var accessToken: String = ""

    private val _ui = MutableStateFlow(
        OwnerUiState(
            darkTheme = prefs.getBoolean("dark_theme", true),
            baseUrl = OwnerCore.DEFAULT_STAGING_BASE
        )
    )
    val ui: StateFlow<OwnerUiState> = _ui.asStateFlow()

    init {
        prefs.edit().remove("base_url").apply()
        bootstrap()
    }

    fun toggleTheme() {
        val next = !_ui.value.darkTheme
        prefs.edit().putBoolean("dark_theme", next).apply()
        _ui.update { it.copy(darkTheme = next) }
    }

    fun reportError(message: String) {
        _ui.update { it.copy(loading = false, errorMessage = message) }
    }

    fun setBaseUrl(url: String) {
        if (url != OwnerCore.DEFAULT_STAGING_BASE) {
            _ui.update { it.copy(errorMessage = "Stage 1 build is locked to Staging only") }
            return
        }
        _ui.update { it.copy(baseUrl = url, googleClientId = "", errorMessage = null) }
        viewModelScope.launch { loadPublicGoogleClientId() }
    }

    fun clearMessages() {
        _ui.update { it.copy(errorMessage = null, infoMessage = null) }
    }

    private fun bootstrap() {
        viewModelScope.launch {
            loadPublicGoogleClientId()
            val refresh = sessionStore.refreshToken()
            if (refresh.isBlank()) {
                _ui.update { it.copy(route = AppRoute.Login) }
                return@launch
            }
            try {
                val res = PaynexApi.postRefresh(_ui.value.baseUrl, refresh)
                applyAuthResponse(res)
                loadProfileAndRoute()
            } catch (e: Exception) {
                // Only a definitive 401 kills the saved session; offline/5xx keeps it.
                if (e is PaynexHttpException && e.statusCode == 401) {
                    sessionStore.clear()
                    accessToken = ""
                }
                _ui.update { it.copy(route = AppRoute.Login, errorMessage = if (e is PaynexHttpException && e.statusCode == 401) null else "Could not restore session (${e.message ?: "network"}). Your saved login is kept; check connection and reopen.") }
            }
        }
    }

    private suspend fun loadPublicGoogleClientId() {
        try {
            val cfg = PaynexApi.getPublicConfig(_ui.value.baseUrl)
            val cid = cfg.cleanString("native_google_client_id", "").trim()
            _ui.update { it.copy(googleClientId = cid) }
        } catch (_: Exception) {
            _ui.update { it.copy(googleClientId = "") }
        }
    }

    /** Guard against double-taps burning the auth rate limit. Returns false if a sign-in is already running. */
    fun beginGoogleSignIn(): Boolean {
        if (_ui.value.loading) return false
        _ui.update { it.copy(loading = true, errorMessage = null) }
        return true
    }

    suspend fun requestGoogleNonce(): String = PaynexApi.postGoogleNonce(_ui.value.baseUrl).getString("nonce")

    fun completeGoogleSignIn(idToken: String, nonce: String) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val res = PaynexApi.postGoogleLogin(_ui.value.baseUrl, idToken, nonce)
                applyAuthResponse(res)
                loadProfileAndRoute()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Google sign-in failed") }
            }
        }
    }

    fun signInWithAdminKey(key: String) {
        val clean = key.trim()
        if (!Regex("^[0-9a-fA-F]{64}$").matches(clean)) {
            _ui.update { it.copy(errorMessage = "Admin key must be 64 hexadecimal characters") }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val res = PaynexApi.postAdminKeyLogin(_ui.value.baseUrl, clean)
                applyAuthResponse(res)
                loadProfileAndRoute()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Admin key sign-in failed") }
            }
        }
    }

    private fun applyAuthResponse(res: org.json.JSONObject) {
        accessToken = res.cleanString("access_token", "")
        val refresh = res.cleanString("refresh_token", "")
        require(accessToken.isNotBlank() && refresh.isNotBlank()) { "Server sign-in response missing tokens (keys: ${res.keys().asSequence().joinToString()})" }
        if (refresh.isNotBlank()) sessionStore.saveRefreshToken(refresh)
        _ui.update {
            it.copy(
                ownerEmail = res.cleanString("owner_email", ""),
                authMethod = res.cleanString("auth_method", ""),
                loading = false
            )
        }
    }

    private suspend fun <T> withValidToken(block: suspend (String) -> T): T {
        return try {
            block(accessToken)
        } catch (e: PaynexHttpException) {
            if (e.statusCode == 401 && sessionStore.refreshToken().isNotBlank()) {
                val refreshed = PaynexApi.postRefresh(_ui.value.baseUrl, sessionStore.refreshToken())
                applyAuthResponse(refreshed)
                block(accessToken)
            } else {
                throw e
            }
        }
    }

    private suspend fun loadProfileAndRoute() {
        val prof = withValidToken { PaynexApi.getOwnerProfile(_ui.value.baseUrl, it) }
        val configured = prof.optBoolean("configured", false)
        val serverUpi = prof.cleanString("upi_id", "")
        val serverPayee = prof.cleanString("payee_name", "")
        val profileUi = OwnerProfileUi(
            configured = configured,
            ownerEmail = prof.cleanString("owner_email", _ui.value.ownerEmail),
            upiId = if (!configured && serverUpi.isBlank()) OwnerCore.DEFAULT_UPI_ID else serverUpi,
            payeeName = if (!configured && serverPayee.isBlank()) OwnerCore.DEFAULT_PAYEE_NAME else serverPayee,
            collectionEnabled = prof.optBoolean("collection_enabled", false)
        )
        val nextRoute = if (profileUi.collectionEnabled) AppRoute.Main else AppRoute.FirstRunSetup
        _ui.update { it.copy(profile = profileUi, route = nextRoute, loading = false) }
        if (nextRoute == AppRoute.Main) refreshAllData()
    }

    fun confirmFirstRunProfile(upiId: String, payeeName: String) {
        if (!OwnerCore.isValidUpiId(upiId)) {
            _ui.update { it.copy(errorMessage = "Enter a valid UPI ID (e.g. kr69@ptyes)") }
            return
        }
        if (payeeName.isBlank()) {
            _ui.update { it.copy(errorMessage = "Payee name is required") }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.patchOwnerProfile(_ui.value.baseUrl, it, upiId, payeeName, true) }
                loadProfileAndRoute()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Could not save profile") }
            }
        }
    }

    fun refreshAllData() {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            // Partial results: one failing section must not discard the rest
            // or present false zeros; failed sections keep previous values.
            val failed = mutableListOf<String>()
            suspend fun <T> partial(name: String, block: suspend () -> T): T? =
                try { block() } catch (e: Exception) { failed += name; null }
            val stats = partial("dashboard") { withValidToken { PaynexApi.getDashboardStats(_ui.value.baseUrl, it) } }
            val ts = partial("chart") { withValidToken { PaynexApi.getDashboardTimeseries(_ui.value.baseUrl, it, 7) } }
            val ordersRes = partial("orders") { withValidToken {
                val f = _ui.value.orderFilter
                PaynexApi.listOrders(_ui.value.baseUrl, it, if (f == "all") null else f)
            } }
            val ledgerRes = partial("ledger") { withValidToken { PaynexApi.getLedger(_ui.value.baseUrl, it) } }
            val ledgerSum = partial("ledger summary") { withValidToken { PaynexApi.getLedgerSummary(_ui.value.baseUrl, it) } }
            val linksRes = partial("payment links") { withValidToken { PaynexApi.listPaymentLinks(_ui.value.baseUrl, it) } }

            val recentList = stats?.optJSONArray("recent_orders")?.let { arr ->
                buildList { for (i in 0 until arr.length()) add(parseOrder(arr.getJSONObject(i))) }
            }
            val ptsList = ts?.optJSONArray("points")?.let { arr ->
                buildList { for (i in 0 until arr.length()) { val o = arr.getJSONObject(i)
                    add(TimeseriesPoint(o.cleanString("day"), o.optLong("total_minor"), o.optInt("count"))) } }
            }
            val ordersList = ordersRes?.optJSONArray("orders")?.let { arr ->
                buildList { for (i in 0 until arr.length()) add(parseOrder(arr.getJSONObject(i))) }
            }
            val ledgerList = ledgerRes?.optJSONArray("entries")?.let { arr ->
                buildList { for (i in 0 until arr.length()) { val o = arr.getJSONObject(i)
                    add(LedgerEntryUi(o.cleanString("id"), o.cleanString("order_id"), o.optLong("amount_minor"),
                        o.cleanString("direction", "credit"), o.cleanString("attested_by"), o.cleanString("note", ""), o.cleanString("created_at"))) } }
            }
            val linksList = linksRes?.optJSONArray("payment_links")?.let { arr ->
                buildList { for (i in 0 until arr.length()) { val o = arr.getJSONObject(i)
                    add(PaymentLinkUi(o.cleanString("id"), o.cleanString("token"), o.optLong("amount_minor"),
                        o.cleanString("label", ""), o.optInt("enabled", 0) == 1, o.optInt("uses", 0), o.optInt("max_uses", 1))) } }
            }
            _ui.update { cur ->
                cur.copy(
                    loading = false,
                    dashboard = if (stats != null) DashboardUi(
                        confirmedTodayMinor = stats.optLong("confirmed_today_minor"),
                        confirmedTodayCount = stats.optInt("confirmed_today_count"),
                        confirmedMonthMinor = stats.optLong("confirmed_month_minor"),
                        confirmedMonthCount = stats.optInt("confirmed_month_count"),
                        pendingMinor = stats.optLong("pending_minor"),
                        pendingCount = stats.optInt("pending_count"),
                        observedReviewMinor = stats.optLong("observed_review_minor"),
                        observedReviewCount = stats.optInt("observed_review_count"),
                        computedAt = stats.cleanString("computed_at"),
                        recentOrders = recentList ?: cur.dashboard.recentOrders,
                        chartPoints = ptsList ?: cur.dashboard.chartPoints
                    ) else cur.dashboard.copy(chartPoints = ptsList ?: cur.dashboard.chartPoints),
                    orders = ordersList ?: cur.orders,
                    ledgerEntries = ledgerList ?: cur.ledgerEntries,
                    ledgerNetMinor = ledgerSum?.optLong("net_minor") ?: cur.ledgerNetMinor,
                    paymentLinks = linksList ?: cur.paymentLinks,
                    errorMessage = if (failed.isEmpty()) null else "Could not refresh: ${failed.joinToString()}. Showing last known values."
                )
            }
        }
    }

    fun setOrderFilter(filter: String) {
        _ui.update { it.copy(orderFilter = filter) }
        refreshAllData()
    }

    fun createCollectOrder(amountInput: String, note: String, expiryMinutes: Int, idempotencyKey: String = UUID.randomUUID().toString()) {
        val minor = OwnerCore.parseAmountToMinor(amountInput)
        val err = OwnerCore.orderAmountError(minor)
        if (err != null || minor == null) {
            _ui.update { it.copy(errorMessage = err ?: "Invalid amount") }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null, infoMessage = null) }
            try {
                val res = withValidToken {
                    PaynexApi.createOrder(_ui.value.baseUrl, it, idempotencyKey, minor, note, expiryMinutes)
                }
                val order = parseOrder(res.getJSONObject("order"))
                _ui.update { it.copy(loading = false, activeCollectOrder = order, activeCollectLinkUrl = null) }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Could not create order") }
            }
        }
    }

    fun createShareableLink(amountInput: String, note: String, expiryMinutes: Int, idempotencyKey: String = UUID.randomUUID().toString()) {
        val minor = OwnerCore.parseAmountToMinor(amountInput)
        val err = OwnerCore.orderAmountError(minor)
        if (err != null || minor == null) {
            _ui.update { it.copy(errorMessage = err ?: "Invalid amount") }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val res = withValidToken {
                    PaynexApi.createPaymentLink(_ui.value.baseUrl, it, idempotencyKey, minor, note.ifBlank { "Payment" }, note, expiryMinutes)
                }
                val linkObj = res.getJSONObject("payment_link")
                val fullUrl = _ui.value.baseUrl.trimEnd('/') + linkObj.cleanString("url")
                _ui.update { it.copy(loading = false, activeCollectLinkUrl = fullUrl, infoMessage = "Payment link created") }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Could not create payment link") }
            }
        }
    }

    fun clearActiveCollect() {
        _ui.update { it.copy(activeCollectOrder = null, activeCollectLinkUrl = null) }
    }

    fun selectOrder(order: OrderUi?) {
        _ui.update { it.copy(selectedOrder = order) }
    }

    fun confirmSelectedOrder(orderId: String, attested: Boolean, utr: String) {
        if (!attested) {
            _ui.update { it.copy(errorMessage = "Check the attestation box after verifying your bank/UPI app.") }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.confirmOrder(_ui.value.baseUrl, it, orderId, true, utr) }
                _ui.update { it.copy(loading = false, selectedOrder = null, infoMessage = "Confirmed by owner & posted to internal ledger") }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Confirm failed") }
            }
        }
    }

    fun rejectSelectedOrder(orderId: String, reason: String) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.rejectOrder(_ui.value.baseUrl, it, orderId, reason) }
                _ui.update { it.copy(loading = false, selectedOrder = null, infoMessage = "Order rejected") }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Reject failed") }
            }
        }
    }

    fun disableLink(linkId: String) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.disablePaymentLink(_ui.value.baseUrl, it, linkId) }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Could not disable link") }
            }
        }
    }

    fun signOut() {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true) }
            val refresh = sessionStore.refreshToken()
            try {
                PaynexApi.postLogout(_ui.value.baseUrl, refresh, accessToken.ifBlank { null })
            } catch (_: Exception) {
                // Best effort server revocation; always clear local Keystore tokens
            }
            sessionStore.clear()
            accessToken = ""
            _ui.update {
                OwnerUiState(
                    route = AppRoute.Login,
                    darkTheme = it.darkTheme,
                    baseUrl = it.baseUrl,
                    googleClientId = it.googleClientId
                )
            }
        }
    }

    // ---- Gateway ----

    fun clearGatewayError() {
        _ui.update { it.copy(gateway = it.gateway.copy(error = null)) }
    }

    fun dismissGatewaySecret() {
        // The value exists only in this state; dropping it is final.
        _ui.update { it.copy(gateway = it.gateway.copy(oneTimeSecret = null)) }
    }

    fun setGatewayMode(mode: String) {
        if (mode != "test" && mode != "live") return
        _ui.update { it.copy(gateway = it.gateway.copy(mode = mode, error = null)) }
    }

    /** Called when the Gateway screen opens; safe to call again to refresh. */
    fun loadGateway() {
        if (_ui.value.gateway.loading || _ui.value.gateway.actionLoading) return
        viewModelScope.launch {
            _ui.update { it.copy(gateway = it.gateway.copy(loading = true, error = null)) }
            try {
                val res = withValidToken { PaynexApi.listGatewayApps(_ui.value.baseUrl, it) }
                val apps = parseGatewayApps(res)
                val selectedId = _ui.value.gateway.selectedAppId
                    .takeIf { id -> apps.any { it.id == id } }
                    ?: apps.firstOrNull()?.id.orEmpty()
                _ui.update {
                    it.copy(gateway = it.gateway.copy(apps = apps, selectedAppId = selectedId, loaded = true))
                }
                if (selectedId.isNotBlank()) loadGatewayDetails(selectedId)
                _ui.update { it.copy(gateway = it.gateway.copy(loading = false)) }
            } catch (e: Exception) {
                _ui.update {
                    it.copy(gateway = it.gateway.copy(
                        loading = false,
                        loaded = true,
                        error = e.message ?: "Could not load gateway apps"
                    ))
                }
            }
        }
    }

    fun selectGatewayApp(appId: String) {
        if (appId.isBlank() || appId == _ui.value.gateway.selectedAppId) return
        _ui.update {
            it.copy(gateway = it.gateway.copy(
                selectedAppId = appId, keys = emptyList(), webhooks = emptyList(), error = null
            ))
        }
        viewModelScope.launch {
            _ui.update { it.copy(gateway = it.gateway.copy(loading = true)) }
            loadGatewayDetails(appId)
            _ui.update { it.copy(gateway = it.gateway.copy(loading = false)) }
        }
    }

    /** Keys + webhooks for one app; a failure in one keeps the other visible. */
    private suspend fun loadGatewayDetails(appId: String) {
        var failure: String? = null
        val keys = try {
            parseGatewayKeys(withValidToken { PaynexApi.listGatewayKeys(_ui.value.baseUrl, it, appId) })
        } catch (e: Exception) {
            failure = e.message ?: "Could not load API keys"
            null
        }
        val webhooks = try {
            parseGatewayWebhooks(withValidToken { PaynexApi.getGatewayWebhooks(_ui.value.baseUrl, it, appId) })
        } catch (e: Exception) {
            if (failure == null) failure = e.message ?: "Could not load webhooks"
            null
        }
        // Ignore stale results if the owner switched apps mid-load.
        if (_ui.value.gateway.selectedAppId != appId) return
        _ui.update {
            it.copy(gateway = it.gateway.copy(
                keys = keys ?: it.gateway.keys,
                webhooks = webhooks ?: it.gateway.webhooks,
                error = failure ?: it.gateway.error
            ))
        }
    }

    fun createGatewayApp(name: String, returnUrl: String, allowedOrigin: String) {
        val cleanName = name.trim()
        if (cleanName.isBlank()) {
            gatewayError("App name is required")
            return
        }
        val returnUrls = splitGatewayList(returnUrl)
        val origins = splitGatewayList(allowedOrigin)
        val badUrl = (returnUrls + origins).firstOrNull { !isValidGatewayUrl(it) }
        if (badUrl != null) {
            gatewayError("Enter a valid https:// URL (http:// only for localhost): $badUrl")
            return
        }
        gatewayAction {
            val res = withValidToken {
                PaynexApi.createGatewayApp(_ui.value.baseUrl, it, cleanName, origins, returnUrls)
            }
            val created = res.optJSONObject("app")?.let { parseGatewayApp(it) }
            if (created != null && created.id.isNotBlank()) {
                _ui.update { state ->
                    state.copy(
                        gateway = state.gateway.copy(
                            apps = listOf(created) + state.gateway.apps.filter { it.id != created.id },
                            selectedAppId = created.id,
                            keys = emptyList(),
                            webhooks = emptyList(),
                            loaded = true
                        ),
                        infoMessage = "Gateway app created"
                    )
                }
            } else {
                // Server accepted but returned no app object; reload the truth.
                val apps = parseGatewayApps(
                    withValidToken { PaynexApi.listGatewayApps(_ui.value.baseUrl, it) }
                )
                _ui.update { state ->
                    state.copy(
                        gateway = state.gateway.copy(
                            apps = apps,
                            selectedAppId = apps.firstOrNull { it.name == cleanName }?.id
                                ?: apps.firstOrNull()?.id.orEmpty(),
                            loaded = true
                        ),
                        infoMessage = "Gateway app created"
                    )
                }
                val selectedId = _ui.value.gateway.selectedAppId
                if (selectedId.isNotBlank()) loadGatewayDetails(selectedId)
            }
        }
    }

    fun createGatewayKey(kind: String) {
        val appId = _ui.value.gateway.selectedAppId
        val mode = _ui.value.gateway.mode
        if (appId.isBlank()) {
            gatewayError("Create or select a gateway app first")
            return
        }
        if (kind != "publishable" && kind != "secret") return
        gatewayAction {
            val res = withValidToken { PaynexApi.createGatewayKey(_ui.value.baseUrl, it, appId, kind, mode) }
            applyRevealedKey(res, kind, mode, rotatedFromId = null)
        }
    }

    fun rotateGatewayKey(keyId: String) {
        val key = _ui.value.gateway.keys.firstOrNull { it.id == keyId } ?: return
        gatewayAction {
            val res = withValidToken { PaynexApi.rotateGatewayKey(_ui.value.baseUrl, it, keyId) }
            applyRevealedKey(res, key.kind, key.mode, rotatedFromId = keyId)
        }
    }

    fun revokeGatewayKey(keyId: String) {
        gatewayAction {
            withValidToken { PaynexApi.revokeGatewayKey(_ui.value.baseUrl, it, keyId) }
            // Reflect the confirmed revoke immediately, then reload the
            // server list (it may keep revoked keys or drop them).
            _ui.update { state ->
                state.copy(
                    gateway = state.gateway.copy(
                        keys = state.gateway.keys.map {
                            if (it.id == keyId) it.copy(status = "revoked") else it
                        }
                    ),
                    infoMessage = "API key revoked"
                )
            }
            val appId = _ui.value.gateway.selectedAppId
            if (appId.isNotBlank()) loadGatewayDetails(appId)
        }
    }

    fun saveGatewayWebhook(url: String) {
        val appId = _ui.value.gateway.selectedAppId
        val mode = _ui.value.gateway.mode
        val cleanUrl = url.trim()
        if (appId.isBlank()) {
            gatewayError("Create or select a gateway app first")
            return
        }
        if (!isValidGatewayUrl(cleanUrl)) {
            gatewayError("Enter a valid https:// webhook URL (http:// only for localhost)")
            return
        }
        val hadWebhook = _ui.value.gateway.webhooks.any { it.mode == mode }
        gatewayAction {
            val res = withValidToken { PaynexApi.putGatewayWebhook(_ui.value.baseUrl, it, appId, mode, cleanUrl) }
            val saved = res.optJSONObject("webhook")?.let { parseGatewayWebhook(it) }
            val secret = res.cleanString("webhook_secret")
            _ui.update { state ->
                val webhooks = if (saved != null) {
                    state.gateway.webhooks.filter { it.mode != saved.mode && it.id != saved.id } + saved
                } else {
                    state.gateway.webhooks
                }
                state.copy(
                    gateway = state.gateway.copy(
                        webhooks = webhooks,
                        oneTimeSecret = if (secret.isNotBlank()) {
                            GatewaySecretReveal(
                                title = "${modeLabel(mode)} webhook secret",
                                value = secret,
                                isSecret = true
                            )
                        } else {
                            state.gateway.oneTimeSecret
                        }
                    ),
                    infoMessage = when {
                        secret.isNotBlank() -> "Webhook saved — copy the secret now"
                        hadWebhook -> "Webhook saved. Secret unchanged; rotate it if you lost it."
                        else -> "Webhook saved"
                    }
                )
            }
            if (saved == null) loadGatewayDetails(appId)
        }
    }

    fun rotateGatewayWebhookSecret() {
        val appId = _ui.value.gateway.selectedAppId
        val mode = _ui.value.gateway.mode
        if (appId.isBlank()) {
            gatewayError("Create or select a gateway app first")
            return
        }
        gatewayAction {
            val res = withValidToken { PaynexApi.rotateGatewayWebhookSecret(_ui.value.baseUrl, it, appId, mode) }
            val secret = res.cleanString("webhook_secret")
            if (secret.isBlank()) {
                gatewayError("Secret was rotated but the server did not return the new value. Rotate again to get a copyable secret.")
            } else {
                _ui.update { state ->
                    state.copy(
                        gateway = state.gateway.copy(
                            oneTimeSecret = GatewaySecretReveal(
                                title = "${modeLabel(mode)} webhook secret",
                                value = secret,
                                isSecret = true
                            )
                        ),
                        infoMessage = "Webhook secret rotated — old secret no longer works"
                    )
                }
            }
        }
    }

    private fun applyRevealedKey(
        res: org.json.JSONObject,
        kind: String,
        mode: String,
        rotatedFromId: String?
    ) {
        val apiKey = res.cleanString("api_key")
        val key = res.optJSONObject("key")?.let { parseGatewayKey(it) }
        _ui.update { state ->
            var keys = state.gateway.keys
            if (rotatedFromId != null) keys = keys.filter { it.id != rotatedFromId }
            if (key != null && key.id.isNotBlank()) {
                keys = listOf(key) + keys.filter { it.id != key.id }
            }
            state.copy(
                gateway = state.gateway.copy(
                    keys = keys,
                    oneTimeSecret = if (apiKey.isNotBlank()) {
                        GatewaySecretReveal(
                            title = "${modeLabel(mode)} ${if (kind == "secret") "secret" else "publishable"} key",
                            value = apiKey,
                            isSecret = kind == "secret"
                        )
                    } else {
                        state.gateway.oneTimeSecret
                    },
                    error = if (apiKey.isBlank()) {
                        "Key was created but the server did not return its value. It cannot be shown again — revoke it and create a new one."
                    } else {
                        state.gateway.error
                    }
                ),
                infoMessage = if (apiKey.isNotBlank()) {
                    if (rotatedFromId != null) "Key rotated — copy the new key now" else "Key created — copy it now"
                } else {
                    state.infoMessage
                }
            )
        }
    }

    private fun modeLabel(mode: String): String = if (mode == "live") "Live" else "Test"

    private fun gatewayError(message: String) {
        _ui.update { it.copy(gateway = it.gateway.copy(error = message)) }
    }

    private fun gatewayAction(block: suspend () -> Unit) {
        if (_ui.value.gateway.actionLoading) return
        viewModelScope.launch {
            _ui.update { it.copy(gateway = it.gateway.copy(actionLoading = true, error = null)) }
            try {
                block()
            } catch (e: Exception) {
                gatewayError(e.message ?: "Gateway request failed")
            } finally {
                _ui.update { it.copy(gateway = it.gateway.copy(actionLoading = false)) }
            }
        }
    }

    private fun splitGatewayList(raw: String): List<String> =
        raw.split(',', '\n').map { it.trim() }.filter { it.isNotEmpty() }.distinct()

    private fun isValidGatewayUrl(value: String): Boolean {
        if (value.any { it.isWhitespace() }) return false
        val lower = value.lowercase()
        if (lower.startsWith("https://")) return lower.length > "https://".length
        // Plain http only for local development endpoints.
        return lower.startsWith("http://localhost") || lower.startsWith("http://127.0.0.1")
    }

    private fun parseGatewayApps(res: org.json.JSONObject): List<GatewayAppUi> {
        val arr = res.optJSONArray("apps") ?: return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { add(parseGatewayApp(it)) }
            }
        }
    }

    private fun parseGatewayApp(o: org.json.JSONObject): GatewayAppUi = GatewayAppUi(
        id = o.cleanString("id"),
        name = o.cleanString("name").ifBlank { "Gateway app" },
        allowedOrigins = parseCleanStringList(o.optJSONArray("allowed_origins")),
        returnUrls = parseCleanStringList(o.optJSONArray("return_urls")),
        createdAt = o.cleanString("created_at")
    )

    private fun parseGatewayKeys(res: org.json.JSONObject): List<GatewayKeyUi> {
        val arr = res.optJSONArray("keys") ?: return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { add(parseGatewayKey(it)) }
            }
        }
    }

    private fun parseGatewayKey(o: org.json.JSONObject): GatewayKeyUi = GatewayKeyUi(
        id = o.cleanString("id"),
        kind = o.cleanString("kind", "publishable"),
        mode = o.cleanString("mode", "test"),
        prefix = o.cleanString("prefix"),
        last4 = o.cleanString("last4"),
        createdAt = o.cleanString("created_at"),
        status = o.cleanString("status"),
        revokedAt = o.cleanString("revoked_at")
    )

    private fun parseGatewayWebhooks(res: org.json.JSONObject): List<GatewayWebhookUi> {
        val arr = res.optJSONArray("webhooks")
        if (arr != null) {
            return buildList {
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { add(parseGatewayWebhook(it)) }
                }
            }
        }
        val single = res.optJSONObject("webhook") ?: return emptyList()
        return listOf(parseGatewayWebhook(single))
    }

    private fun parseGatewayWebhook(o: org.json.JSONObject): GatewayWebhookUi {
        val enabledRaw = if (o.isNull("enabled")) null else o.opt("enabled")
        return GatewayWebhookUi(
            id = o.cleanString("id"),
            mode = o.cleanString("mode", "test"),
            url = o.cleanString("url"),
            enabled = when (enabledRaw) {
                is Boolean -> enabledRaw
                is Number -> enabledRaw.toInt() == 1
                is String -> enabledRaw.equals("true", ignoreCase = true) || enabledRaw == "1"
                else -> true
            }
        )
    }

    private fun parseCleanStringList(arr: org.json.JSONArray?): List<String> {
        if (arr == null) return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                if (!arr.isNull(i)) {
                    val value = OwnerCore.cleanNullableString(arr.optString(i, ""))
                    if (value.isNotBlank()) add(value)
                }
            }
        }
    }

    /**
     * optString that never surfaces JSON null as the literal text "null"
     * (note / label / customer / timestamps included). Blank or null values
     * fall back to [fallback].
     */
    private fun org.json.JSONObject.cleanString(key: String, fallback: String = ""): String {
        if (isNull(key)) return fallback
        val value = OwnerCore.cleanNullableString(optString(key, ""))
        return value.ifBlank { fallback }
    }

    private fun parseOrder(o: org.json.JSONObject): OrderUi {
        val payable = o.optLong("payable_amount_minor")
        return OrderUi(
            id = o.cleanString("id"),
            reference = o.cleanString("reference").ifBlank { o.cleanString("order_number") },
            payableAmountMinor = if (payable != 0L) payable else o.optLong("amount_minor"),
            status = o.cleanString("status", "pending"),
            note = o.cleanString("note").ifBlank { o.cleanString("description") },
            upiIntent = o.cleanString("upi_intent"),
            utrMasked = o.cleanString("utr_masked"),
            createdAt = o.cleanString("created_at"),
            expiresAt = o.cleanString("expires_at"),
            observedAt = o.cleanString("observed_at"),
            confirmedAt = o.cleanString("confirmed_at"),
            rejectionReason = o.cleanString("rejection_reason"),
            customerName = o.cleanString("customer_name").ifBlank { o.cleanString("customerName") }
        )
    }
}
