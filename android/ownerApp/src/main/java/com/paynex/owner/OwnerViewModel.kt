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
    val rejectionReason: String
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
    val paymentLinks: List<PaymentLinkUi> = emptyList()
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
            val cid = cfg.optString("native_google_client_id", "").trim()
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
        accessToken = res.optString("access_token", "")
        val refresh = res.optString("refresh_token", "")
        require(accessToken.isNotBlank() && refresh.isNotBlank()) { "Server sign-in response missing tokens (keys: ${res.keys().asSequence().joinToString()})" }
        if (refresh.isNotBlank()) sessionStore.saveRefreshToken(refresh)
        _ui.update {
            it.copy(
                ownerEmail = res.optString("owner_email", ""),
                authMethod = res.optString("auth_method", ""),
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
        val serverUpi = prof.optString("upi_id", "")
        val serverPayee = prof.optString("payee_name", "")
        val profileUi = OwnerProfileUi(
            configured = configured,
            ownerEmail = prof.optString("owner_email", _ui.value.ownerEmail),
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
            try {
                val stats = withValidToken { PaynexApi.getDashboardStats(_ui.value.baseUrl, it) }
                val ts = withValidToken { PaynexApi.getDashboardTimeseries(_ui.value.baseUrl, it, 7) }
                val ordersRes = withValidToken {
                    val f = _ui.value.orderFilter
                    PaynexApi.listOrders(_ui.value.baseUrl, it, if (f == "all") null else f)
                }
                val ledgerRes = withValidToken { PaynexApi.getLedger(_ui.value.baseUrl, it) }
                val ledgerSum = withValidToken { PaynexApi.getLedgerSummary(_ui.value.baseUrl, it) }
                val linksRes = withValidToken { PaynexApi.listPaymentLinks(_ui.value.baseUrl, it) }

                val recentArr = stats.optJSONArray("recent_orders")
                val recentList = buildList {
                    if (recentArr != null) {
                        for (i in 0 until recentArr.length()) add(parseOrder(recentArr.getJSONObject(i)))
                    }
                }
                val ptsArr = ts.optJSONArray("points")
                val ptsList = buildList {
                    if (ptsArr != null) {
                        for (i in 0 until ptsArr.length()) {
                            val o = ptsArr.getJSONObject(i)
                            add(TimeseriesPoint(o.optString("day"), o.optLong("total_minor"), o.optInt("count")))
                        }
                    }
                }
                val ordersArr = ordersRes.optJSONArray("orders")
                val ordersList = buildList {
                    if (ordersArr != null) {
                        for (i in 0 until ordersArr.length()) add(parseOrder(ordersArr.getJSONObject(i)))
                    }
                }
                val ledgerArr = ledgerRes.optJSONArray("entries")
                val ledgerList = buildList {
                    if (ledgerArr != null) {
                        for (i in 0 until ledgerArr.length()) {
                            val o = ledgerArr.getJSONObject(i)
                            add(
                                LedgerEntryUi(
                                    id = o.optString("id"),
                                    orderId = o.optString("order_id"),
                                    amountMinor = o.optLong("amount_minor"),
                                    direction = o.optString("direction", "credit"),
                                    attestedBy = o.optString("attested_by"),
                                    note = o.optString("note", ""),
                                    createdAt = o.optString("created_at")
                                )
                            )
                        }
                    }
                }
                val linksArr = linksRes.optJSONArray("payment_links")
                val linksList = buildList {
                    if (linksArr != null) {
                        for (i in 0 until linksArr.length()) {
                            val o = linksArr.getJSONObject(i)
                            add(
                                PaymentLinkUi(
                                    id = o.optString("id"),
                                    token = o.optString("token"),
                                    amountMinor = o.optLong("amount_minor"),
                                    label = o.optString("label", ""),
                                    enabled = o.optInt("enabled", 0) == 1,
                                    uses = o.optInt("uses", 0),
                                    maxUses = o.optInt("max_uses", 1)
                                )
                            )
                        }
                    }
                }

                _ui.update {
                    it.copy(
                        loading = false,
                        dashboard = DashboardUi(
                            confirmedTodayMinor = stats.optLong("confirmed_today_minor"),
                            confirmedTodayCount = stats.optInt("confirmed_today_count"),
                            confirmedMonthMinor = stats.optLong("confirmed_month_minor"),
                            confirmedMonthCount = stats.optInt("confirmed_month_count"),
                            pendingMinor = stats.optLong("pending_minor"),
                            pendingCount = stats.optInt("pending_count"),
                            observedReviewMinor = stats.optLong("observed_review_minor"),
                            observedReviewCount = stats.optInt("observed_review_count"),
                            computedAt = stats.optString("computed_at"),
                            recentOrders = recentList,
                            chartPoints = ptsList
                        ),
                        orders = ordersList,
                        ledgerEntries = ledgerList,
                        ledgerNetMinor = ledgerSum.optLong("net_minor"),
                        paymentLinks = linksList
                    )
                }
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = e.message ?: "Refresh failed") }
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
                val fullUrl = _ui.value.baseUrl.trimEnd('/') + linkObj.getString("url")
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

    private fun parseOrder(o: org.json.JSONObject): OrderUi = OrderUi(
        id = o.optString("id"),
        reference = o.optString("reference"),
        payableAmountMinor = o.optLong("payable_amount_minor"),
        status = o.optString("status", "pending"),
        note = o.optString("note", ""),
        upiIntent = o.optString("upi_intent", ""),
        utrMasked = o.optString("utr_masked", ""),
        createdAt = o.optString("created_at", ""),
        expiresAt = o.optString("expires_at", ""),
        observedAt = o.optString("observed_at", ""),
        confirmedAt = o.optString("confirmed_at", ""),
        rejectionReason = o.optString("rejection_reason", "")
    )
}
