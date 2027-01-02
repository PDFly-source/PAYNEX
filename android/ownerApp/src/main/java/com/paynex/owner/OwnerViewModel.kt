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
    val collectionEnabled: Boolean = false,
    val dailyCapMinor: Long = 0L,
    val monthlyCapMinor: Long = 0L,
    val maxOrderMinor: Long = 0L
)

data class OrderUi(
    val id: String,
    val reference: String,
    val payableAmountMinor: Long,
    val status: String,
    val note: String,
    val upiIntent: String,
    val upiOpenIntent: String = "",
    val utrMasked: String,
    val createdAt: String,
    val expiresAt: String,
    val observedAt: String,
    val confirmedAt: String,
    val rejectionReason: String,
    val customerName: String = "",
    val baseAmountMinor: Long = 0L,
    val offsetPaise: Int = 0,
    val screenshotUrl: String = "",
    val duplicateFlag: Boolean = false,
    val mismatchFlag: Boolean = false,
    val claimedAmountMinor: Long = 0L,
    val disputeNote: String = "",
    val archived: Boolean = false,
    val appSource: String = "",
    val mode: String = "live",
    val autoConfirmed: Boolean = false,
    val customerRef: String = "",
    val confirmationLabel: String = "",
    val collectionMode: String = "personal_qr"
) {
    val isMerchantOrder: Boolean get() = collectionMode == "merchant_intent"
    /** Observed review is ONLY for mismatch / duplicate / ambiguous. */
    val needsReview: Boolean
        get() = status == "observed_paid" && (duplicateFlag || mismatchFlag)
    val statusLabel: String
        get() = when {
            status == "confirmed" && confirmationLabel.isNotBlank() -> confirmationLabel
            autoConfirmed && status == "confirmed" -> "Auto-confirmed • Notification matched"
            status == "confirmed" -> "Confirmed by owner"
            needsReview -> "Observed — review needed"
            status == "observed_paid" -> "Observed paid"
            else -> status.replace('_', ' ').replaceFirstChar { it.uppercase() }
        }
}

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
    val chartPoints: List<TimeseriesPoint> = emptyList(),
    val expiredCount: Int = 0,
    val rejectedCount: Int = 0,
    val autoConfirmedTodayCount: Int = 0
)

data class LedgerEntryUi(
    val id: String,
    val orderId: String,
    val amountMinor: Long,
    val direction: String,
    val attestedBy: String,
    val note: String,
    val createdAt: String,
    val kind: String = "collection",
    val tags: List<String> = emptyList(),
    val appSource: String = "",
    val bankMatched: Boolean = false,
    val autoConfirmed: Boolean = false
)

data class PaymentLinkUi(
    val id: String,
    val token: String,
    val amountMinor: Long,
    val label: String,
    val enabled: Boolean,
    val uses: Int,
    val maxUses: Int,
    val url: String = "",
    val note: String = "",
    val expiresAt: String = "",
    val createdAt: String = ""
)

data class UnmatchedUi(
    val id: String,
    val amountMinor: Long,
    val utrMasked: String,
    val appLabel: String,
    val observedAt: String,
    val local: Boolean = false
)

data class DeviceUi(val id: String, val label: String, val lastSeenAt: String, val current: Boolean)

data class WebhookLogUi(
    val id: String, val event: String, val status: String,
    val attempts: Int, val createdAt: String, val detail: String
)

data class PendingScreenshotUi(
    val id: String,
    val orderId: String,
    val source: String,
    val createdAt: String,
    val verificationStatus: String
)

data class Stage15UiState(
    val unmatched: List<UnmatchedUi> = emptyList(),
    val customers: List<CustomerLocal> = emptyList(),
    val devices: List<DeviceUi> = emptyList(),
    val devicesLoaded: Boolean = false,
    val webhookLogs: List<WebhookLogUi> = emptyList(),
    val webhookLogsLoaded: Boolean = false,
    val healthText: String = "",
    val healthLatencyMs: Long = -1L,
    val playgroundResult: String = "",
    val idempotencyResult: String = "",
    val queueCount: Int = 0,
    val diagnostics: List<String> = emptyList(),
    val verifyUtrResult: String = "",
    val simulatorResult: String = "",
    val localProofServerStatus: String = "",
    val verifyResult: String = "",
    val pendingScreenshots: List<PendingScreenshotUi> = emptyList(),
    val merchantTestIntent: String = "",
    val merchantStatusText: String = ""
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
    val gateway: GatewayUiState = GatewayUiState(),
    val settings: OwnerSettings = OwnerSettings(),
    val stage15: Stage15UiState = Stage15UiState()
)

class OwnerViewModel(application: Application) : AndroidViewModel(application) {
    private val prefs = application.getSharedPreferences("paynex_owner_prefs", Context.MODE_PRIVATE)
    private val sessionStore = NativeOwnerSessionStore(application)

    private var accessToken: String = ""

    private val _ui = MutableStateFlow(
        OwnerUiState(
            darkTheme = prefs.getBoolean("dark_theme", true),
            baseUrl = OwnerCore.DEFAULT_STAGING_BASE,
            settings = LocalSettingsStore.load(application),
            stage15 = Stage15UiState(
                queueCount = LocalProofQueue.readAll(application).size,
                diagnostics = DiagnosticsLog.read(application)
            )
        )
    )
    private var knownAutoConfirmedIds: Set<String>? = null
    val ui: StateFlow<OwnerUiState> = _ui.asStateFlow()

    init {
        prefs.edit().remove("base_url").apply()
        // Periodic flush+rebind+reconcile even while the app is closed.
        LocalProofWorker.schedulePeriodic(application)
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
                val res = try {
                    PaynexApi.postRefresh(_ui.value.baseUrl, refresh)
                } catch (e: PaynexHttpException) {
                    // Listener/worker refreshed first and saved the new
                    // token: retry once with the stored one instead of
                    // treating the race as a dead session.
                    val storedNow = sessionStore.refreshToken()
                    if ((e.errorCode == "refresh_token_rotated_recently" || e.statusCode == 401) &&
                        storedNow.isNotBlank() && storedNow != refresh
                    ) {
                        PaynexApi.postRefresh(_ui.value.baseUrl, storedNow)
                    } else throw e
                }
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
        if (accessToken.isNotBlank()) LocalProof.saveAccessToken(getApplication<Application>(), accessToken)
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
            collectionEnabled = prof.optBoolean("collection_enabled", false),
            dailyCapMinor = prof.optLong("daily_cap_minor"),
            monthlyCapMinor = prof.optLong("monthly_cap_minor"),
            maxOrderMinor = prof.optLong("max_order_minor")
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
                    add(parseLedgerEntry(o)) } }
            }
            val linksList = linksRes?.optJSONArray("payment_links")?.let { arr ->
                buildList { for (i in 0 until arr.length()) { val o = arr.getJSONObject(i)
                    val rawUrl = o.cleanString("url")
                    add(PaymentLinkUi(o.cleanString("id"), o.cleanString("token"), o.optLong("amount_minor"),
                        o.cleanString("label", ""), o.optInt("enabled", 0) == 1 || o.optBoolean("enabled", false),
                        o.optInt("uses", 0), o.optInt("max_uses", 1),
                        url = if (rawUrl.startsWith("http")) rawUrl
                            else if (rawUrl.isNotBlank()) _ui.value.baseUrl.trimEnd('/') + rawUrl
                            else if (o.cleanString("token").isNotBlank()) _ui.value.baseUrl.trimEnd('/') + "/pay/" + o.cleanString("token")
                            else "",
                        note = o.cleanString("note"), expiresAt = o.cleanString("expires_at"),
                        createdAt = o.cleanString("created_at"))) } }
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
                        chartPoints = ptsList ?: cur.dashboard.chartPoints,
                        expiredCount = stats.optInt("expired_count"),
                        rejectedCount = stats.optInt("rejected_count"),
                        autoConfirmedTodayCount = stats.optInt("auto_confirmed_today_count")
                    ) else cur.dashboard.copy(chartPoints = ptsList ?: cur.dashboard.chartPoints),
                    orders = ordersList ?: cur.orders,
                    // Collect screen must never show stale Pending after a
                    // server auto-confirm: sync the active order by id.
                    activeCollectOrder = cur.activeCollectOrder?.let { active ->
                        val fresh = (ordersList ?: emptyList()).firstOrNull { it.id == active.id }
                            ?: (recentList ?: emptyList()).firstOrNull { it.id == active.id }
                        // List rows carry no UPI intent; keep the QR payload.
                        fresh?.copy(
                            upiIntent = fresh.upiIntent.ifBlank { active.upiIntent },
                            upiOpenIntent = fresh.upiOpenIntent.ifBlank { active.upiOpenIntent }
                        ) ?: active
                    },
                    ledgerEntries = ledgerList ?: cur.ledgerEntries,
                    ledgerNetMinor = ledgerSum?.optLong("net_minor") ?: cur.ledgerNetMinor,
                    paymentLinks = linksList ?: cur.paymentLinks,
                    errorMessage = if (failed.isEmpty()) null else "Could not refresh: ${failed.joinToString()}. Showing last known values."
                )
            }
            onDataRefreshed()
            loadStage15Extras()
        }
    }

    /** Widget + auto-confirm side effects (voice / receipt / Telegram). */
    private suspend fun onDataRefreshed() {
        val state = _ui.value
        LocalProof.recordTodayCollection(getApplication<Application>(), state.dashboard.confirmedTodayMinor)
        val autoOrders = (state.orders + state.dashboard.recentOrders)
            .filter { it.autoConfirmed && it.status == "confirmed" }
            .distinctBy { it.id }
        val known = knownAutoConfirmedIds
        knownAutoConfirmedIds = autoOrders.map { it.id }.toSet()
        if (known == null) return // first load seeds only; no replay announcements
        val fresh = autoOrders.filter { it.id !in known }
        for (order in fresh) {
            DiagnosticsLog.log(getApplication<Application>(), "Auto-confirmed • Notification matched ${OwnerCore.formatMinor(order.payableAmountMinor)} ${order.reference}")
            if (state.settings.ttsEnabled) {
                VoiceTts.announceAutoConfirmed(getApplication<Application>(), order.payableAmountMinor, state.settings)
            }
            if (state.settings.autoReceiptEnabled) {
                ShareExport.saveReceiptToGallery(
                    getApplication<Application>(), order, state.settings,
                    state.profile.payeeName, state.profile.upiId
                )
            }
            if (state.settings.telegramNotifyEnabled) {
                runCatching {
                    withValidToken {
                        PaynexApi.postTelegramNotify(state.baseUrl, it, org.json.JSONObject()
                            .put("chat_id", state.settings.telegramChatId)
                            .put("event", "auto_confirmed")
                            .put("order_id", order.id)
                            .put("amount_minor", order.payableAmountMinor)
                            .put("message", "Auto-confirmed • Notification matched ${OwnerCore.formatMinor(order.payableAmountMinor)} (${order.reference})"))
                    }
                }
            }
        }
        if (fresh.isNotEmpty()) {
            _ui.update { it.copy(infoMessage = "Auto-confirmed • Notification matched ${OwnerCore.formatMinor(fresh.first().payableAmountMinor)}") }
        }
        refreshLocalStage15Counts()
    }

    fun refreshLocalStage15Counts() {
        // Reload settings too: returning from Android notification-access
        // settings with permission granted auto-enables LocalProof
        // (LocalSettingsStore.load), and the UI must show that at once.
        val settings = LocalSettingsStore.load(getApplication<Application>())
        _ui.update {
            it.copy(
                settings = settings,
                stage15 = it.stage15.copy(
                    queueCount = LocalProofQueue.readAll(getApplication<Application>()).size,
                    diagnostics = DiagnosticsLog.read(getApplication<Application>())
                )
            )
        }
    }

    /** Unmatched + customers from server when available; local fallbacks otherwise. */
    private suspend fun loadStage15Extras() {
        val localUnmatched = LocalProofQueue.readUnmatched(getApplication<Application>()).map { o ->
            UnmatchedUi(
                id = o.cleanString("id"),
                amountMinor = o.optLong("amount_minor"),
                utrMasked = Stage15Core.maskUtr(o.cleanString("utr")),
                appLabel = o.cleanString("app_label").ifBlank { appLabelForPackage(o.cleanString("app_package")) },
                observedAt = o.cleanString("observed_at"),
                local = true
            )
        }
        val serverUnmatched: List<UnmatchedUi>? = try {
            val res = withValidToken { PaynexApi.getUnmatched(_ui.value.baseUrl, it) }
            val arr = res.optJSONArray("unmatched") ?: res.optJSONArray("items")
            arr?.let { a -> buildList<UnmatchedUi> { for (i in 0 until a.length()) { val o = a.getJSONObject(i)
                add(UnmatchedUi(o.cleanString("id"), o.optLong("amount_minor"),
                    o.cleanString("utr_masked").ifBlank { Stage15Core.maskUtr(o.cleanString("utr")) },
                    o.cleanString("app_label").ifBlank { appLabelForPackage(o.cleanString("source_package").ifBlank { o.cleanString("app_package") }) },
                    o.cleanString("observed_at"))) } } }
        } catch (_: Exception) { null }
        val serverCustomers: List<CustomerLocal>? = try {
            val res = withValidToken { PaynexApi.getCustomers(_ui.value.baseUrl, it) }
            val arr = res.optJSONArray("customers") ?: res.optJSONArray("items")
            arr?.let { a -> buildList<CustomerLocal> { for (i in 0 until a.length()) { val o = a.getJSONObject(i)
                // Flags endpoint keys on customer_ref, never the row id.
                val key = o.cleanString("customer_ref").ifBlank { o.cleanString("name") }
                    .ifBlank { o.cleanString("id") }
                val flags = _ui.value.settings.customerFlags[key]
                add(CustomerLocal(key,
                    o.cleanString("display_name").ifBlank { o.cleanString("name") }.ifBlank { key },
                    o.optBoolean("is_vip", o.optBoolean("vip", flags?.first ?: false)),
                    o.optBoolean("is_blocked", o.optBoolean("blocked", flags?.second ?: false)),
                    o.optInt("order_count"),
                    if (o.has("confirmed_minor")) o.optLong("confirmed_minor") else o.optLong("total_minor"),
                    o.cleanString("last_order_at").ifBlank { o.cleanString("last_at") })) } } }
        } catch (_: Exception) { null }
        _ui.update { cur ->
            cur.copy(stage15 = cur.stage15.copy(
                unmatched = (serverUnmatched ?: emptyList()) + localUnmatched,
                customers = serverCustomers ?: deriveCustomers(cur)
            ))
        }
    }

    private fun deriveCustomers(state: OwnerUiState): List<CustomerLocal> {
        val grouped = (state.orders + state.dashboard.recentOrders)
            .filter { it.customerName.isNotBlank() || it.customerRef.isNotBlank() }
            .distinctBy { it.id }
            .groupBy { it.customerRef.ifBlank { it.customerName } }
        return grouped.map { (key, orders) ->
            val flags = state.settings.customerFlags[key]
            CustomerLocal(
                key = key,
                name = orders.first().customerName.ifBlank { key },
                vip = flags?.first ?: false,
                blocked = flags?.second ?: false,
                orderCount = orders.size,
                totalMinor = orders.filter { it.status == "confirmed" }.sumOf { it.payableAmountMinor },
                lastAt = orders.maxOfOrNull { it.createdAt } ?: ""
            )
        }.sortedByDescending { it.totalMinor }
    }

    fun setOrderFilter(filter: String) {
        _ui.update { it.copy(orderFilter = filter) }
        refreshAllData()
    }

    /** Poll the Collect order until it confirms/expires (3s cadence). */
    fun pollActiveCollectOrder() {
        val active = _ui.value.activeCollectOrder ?: return
        if (active.status !in listOf("pending", "observed_paid")) return
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getOrder(_ui.value.baseUrl, it, active.id) }
                val parsed = parseOrder(res.getJSONObject("order"))
                val fresh = parsed.copy(
                    upiIntent = parsed.upiIntent.ifBlank { active.upiIntent },
                    upiOpenIntent = parsed.upiOpenIntent.ifBlank { active.upiOpenIntent }
                )
                _ui.update { cur ->
                    cur.copy(
                        activeCollectOrder = if (cur.activeCollectOrder?.id == fresh.id) fresh
                            else cur.activeCollectOrder,
                        orders = cur.orders.map { if (it.id == fresh.id) fresh else it }
                    )
                }
                if (fresh.status == "confirmed" && active.status != "confirmed") {
                    DiagnosticsLog.log(
                        getApplication<Application>(),
                        "Collect order ${fresh.reference} confirmed" +
                            if (fresh.autoConfirmed) " (auto-confirmed, notification matched)" else ""
                    )
                    refreshAllData()
                }
            } catch (_: Exception) { /* next poll retries */ }
        }
    }

    fun createCollectOrder(amountInput: String, note: String, expiryMinutes: Int, idempotencyKey: String = UUID.randomUUID().toString()) {
        if (_ui.value.loading) return // double-tap must not mint twin orders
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
                    PaynexApi.createOrder(_ui.value.baseUrl, it, idempotencyKey, minor, note, expiryMinutes, if (_ui.value.settings.sandboxMode) "test" else "live")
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
            LocalProof.clearAccessToken(getApplication<Application>())
            accessToken = ""
            knownAutoConfirmedIds = null
            _ui.update {
                OwnerUiState(
                    route = AppRoute.Login,
                    darkTheme = it.darkTheme,
                    baseUrl = it.baseUrl,
                    googleClientId = it.googleClientId,
                    settings = it.settings
                )
            }
        }
    }

    // ---- Gateway ----

    // ================= Stage 1.5 actions =================

    fun updateSettings(transform: (OwnerSettings) -> OwnerSettings) {
        val next = transform(_ui.value.settings)
        LocalSettingsStore.save(getApplication<Application>(), next)
        _ui.update { it.copy(settings = next) }
        PaynexWidgetProvider.refresh(getApplication<Application>())
    }

    fun showInfo(message: String) = _ui.update { it.copy(infoMessage = message) }

    /**
     * Server-first with honest on-device fallback: if the endpoint is not
     * deployed yet (404) or unreachable, the local change is kept and the
     * owner is told it is device-only for now. Never a fake server success.
     */
    private fun serverOrLocal(
        label: String,
        local: () -> Unit,
        server: suspend (String) -> Unit
    ) {
        local()
        viewModelScope.launch {
            try {
                withValidToken { server(it) }
                _ui.update { it.copy(infoMessage = "$label saved") }
            } catch (e: Exception) {
                val msg = if (e is PaynexHttpException && e.statusCode == 404)
                    "$label saved on this device (server endpoint not deployed yet)"
                else "$label saved on this device; server sync failed: ${e.message ?: "network"}"
                _ui.update { it.copy(infoMessage = msg) }
                DiagnosticsLog.log(getApplication<Application>(), "$label local-only: ${e.message}")
            }
        }
    }

    fun setCollectionPaused(paused: Boolean) {
        serverOrLocal(if (paused) "Collection paused" else "Collection resumed",
            local = { updateSettings { it.copy(collectionPaused = paused) } }
        ) { token -> PaynexApi.postCollectionPause(_ui.value.baseUrl, token, paused) }
    }

    fun setSandboxMode(enabled: Boolean) {
        serverOrLocal(if (enabled) "Sandbox/test mode ON" else "Live mode ON",
            local = { updateSettings { it.copy(sandboxMode = enabled) } }
        ) { token -> PaynexApi.postSandbox(_ui.value.baseUrl, token, enabled) }
    }

    fun setAutoConfirm(enabled: Boolean) {
        serverOrLocal(if (enabled) "Auto-confirm ON" else "Auto-confirm OFF (manual review)",
            local = { updateSettings { it.copy(autoConfirmEnabled = enabled) } }
        ) { token ->
            PaynexApi.patchProfileExtras(_ui.value.baseUrl, token,
                org.json.JSONObject().put("auto_confirm", enabled))
        }
    }

    // ---- Screenshot/UTR verification + Merchant Intent Mode ----

    fun setScreenshotUtrAutoConfirm(enabled: Boolean) {
        serverOrLocal(
            if (enabled) "Screenshot/UTR auto-confirm ON" else "Screenshot/UTR auto-confirm OFF (review)",
            local = { updateSettings { it.copy(autoConfirmScreenshotUtrEnabled = enabled) } }
        ) { token ->
            PaynexApi.patchMasterSettings(_ui.value.baseUrl, token,
                org.json.JSONObject().put("auto_confirm_screenshot_utr_enabled", enabled))
        }
    }

    /** Pull server toggle + merchant config into local settings. */
    fun syncVerifyIntentSettings() {
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getMasterSettings(_ui.value.baseUrl, it) }
                val settingsObj = res.optJSONObject("settings") ?: res
                val merchant = settingsObj.optJSONObject("merchant_intent")
                updateSettings { cur ->
                    cur.copy(
                        autoConfirmScreenshotUtrEnabled =
                            settingsObj.optBoolean("auto_confirm_screenshot_utr_enabled", true),
                        merchantIntentEnabled =
                            merchant?.optBoolean("enabled", cur.merchantIntentEnabled)
                                ?: cur.merchantIntentEnabled,
                        merchantVpa = merchant?.cleanString("vpa")?.ifBlank { cur.merchantVpa }
                            ?: cur.merchantVpa,
                        merchantName = merchant?.cleanString("name")?.ifBlank { cur.merchantName }
                            ?: cur.merchantName,
                        merchantMcc = merchant?.cleanString("mcc")?.ifBlank { cur.merchantMcc }
                            ?: cur.merchantMcc,
                        merchantOrgid = merchant?.cleanString("orgid") ?: cur.merchantOrgid,
                        merchantSign = merchant?.cleanString("sign") ?: cur.merchantSign,
                        merchantProvider = merchant?.cleanString("provider") ?: cur.merchantProvider,
                        merchantVerifiedAttested =
                            merchant?.cleanString("verified_at")?.isNotBlank()
                                ?: cur.merchantVerifiedAttested,
                        merchantLastTestStatus =
                            merchant?.cleanString("last_test_status") ?: cur.merchantLastTestStatus
                    )
                }
            } catch (_: Exception) {
                // Offline / not deployed: keep local settings, no fake sync.
            }
        }
    }

    fun saveMerchantIntent(
        enabled: Boolean, vpa: String, name: String, mcc: String,
        orgid: String, provider: String, attested: Boolean, sign: String = ""
    ) {
        serverOrLocal(if (enabled) "Merchant Intent Mode ON" else "Merchant settings saved",
            local = {
                updateSettings {
                    it.copy(
                        merchantIntentEnabled = enabled,
                        merchantVpa = vpa.trim().lowercase(),
                        merchantName = name.trim(),
                        merchantMcc = mcc.trim(),
                        merchantOrgid = orgid.trim(),
                        merchantSign = sign.trim(),
                        merchantProvider = provider,
                        merchantVerifiedAttested = attested
                    )
                }
            }
        ) { token ->
            PaynexApi.patchMasterSettings(_ui.value.baseUrl, token, org.json.JSONObject()
                .put("merchant_intent", org.json.JSONObject()
                    .put("enabled", enabled)
                    .put("vpa", vpa.trim().lowercase())
                    .put("name", name.trim())
                    .put("mcc", mcc.trim())
                    .put("orgid", orgid.trim()).put("sign", sign.trim())
                    .put("provider", provider)
                    .put("verified_attested", attested)))
        }
    }

    private fun verifyOutcomeText(res: org.json.JSONObject): String {
        val outcome = res.cleanString("outcome").ifBlank { res.cleanString("code") }
        val label = res.cleanString("confirmation_label")
        val reason = res.cleanString("reason")
        return when {
            res.optBoolean("auto_confirmed", false) ->
                "${label.ifBlank { VerifyIntentCore.SCREENSHOT_UTR_LABEL }} • Bank verified: No"
            res.optBoolean("already_confirmed", false) ->
                "Already confirmed by an earlier proof — exactly once, no double ledger/webhook • Bank verified: No"
            outcome == "screenshot_stored_review" ->
                "Screenshot stored for OCR review — not confirmed yet"
            else -> "Sent to review: ${reason.ifBlank { outcome }} • Bank verified: No"
        }
    }

    /** Paste-UTR / OCR-fields verification against a pending live order. */
    fun submitVerifyPayment(
        orderId: String?,
        utr: String,
        amountMinor: Long?,
        fields: VerifyIntentCore.OcrFields? = null,
        screenshotId: String? = null
    ) {
        if (!VerifyIntentCore.isValidUtr12(utr)) {
            _ui.update { it.copy(stage15 = it.stage15.copy(
                verifyResult = "UTR must be exactly 12 digits")) }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val body = org.json.JSONObject()
                    .put("utr", VerifyIntentCore.normalizeUtr(utr))
                    .put("source", if (fields != null) "owner_screenshot" else "owner_utr")
                if (!orderId.isNullOrBlank()) body.put("order_id", orderId)
                if (amountMinor != null && amountMinor > 0) body.put("amount_minor", amountMinor)
                if (fields != null) {
                    fields.amountMinor?.let { body.put("extracted_amount_minor", it) }
                    fields.payeeVpa?.let { body.put("extracted_payee_vpa", it) }
                    fields.payeeName?.let { body.put("extracted_payee_name", it) }
                    fields.paidAtIso?.let { body.put("extracted_paid_at", it) }
                    if (fields.failed) body.put("ocr_failed", true)
                    if (fields.success) body.put("ocr_success", true)
                    body.put("ocr_engine", ScreenshotOcr.ENGINE)
                }
                if (!screenshotId.isNullOrBlank()) body.put("screenshot_id", screenshotId)
                val (_, res) = withValidToken {
                    PaynexApi.postVerifyPayment(_ui.value.baseUrl, it, body)
                }
                _ui.update { it.copy(loading = false,
                    stage15 = it.stage15.copy(verifyResult = verifyOutcomeText(res))) }
                refreshAllData()
                loadVerifications()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false,
                    stage15 = it.stage15.copy(
                        verifyResult = "Verification failed: ${e.message ?: "network"}")) }
            }
        }
    }

    /** Upload screenshot + on-device OCR fields for an order; may auto-confirm. */
    fun uploadScreenshotVerify(
        orderId: String,
        contentType: String,
        dataBase64: String,
        fields: VerifyIntentCore.OcrFields
    ) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val body = org.json.JSONObject()
                    .put("content_type", contentType)
                    .put("data_base64", dataBase64)
                    .put("ocr_engine", ScreenshotOcr.ENGINE)
                fields.utr?.let { body.put("utr", it) }
                fields.amountMinor?.let { body.put("extracted_amount_minor", it) }
                fields.payeeVpa?.let { body.put("extracted_payee_vpa", it) }
                fields.payeeName?.let { body.put("extracted_payee_name", it) }
                fields.paidAtIso?.let { body.put("extracted_paid_at", it) }
                if (fields.failed) body.put("ocr_failed", true)
                if (fields.success) body.put("ocr_success", true)
                val (_, res) = withValidToken {
                    PaynexApi.postOrderScreenshot(_ui.value.baseUrl, it, orderId, body)
                }
                _ui.update { it.copy(loading = false,
                    stage15 = it.stage15.copy(verifyResult = verifyOutcomeText(res))) }
                refreshAllData()
                loadVerifications()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false,
                    stage15 = it.stage15.copy(
                        verifyResult = "Screenshot upload failed: ${e.message ?: "network"}")) }
            }
        }
    }

    fun loadVerifications() {
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getVerifications(_ui.value.baseUrl, it) }
                val arr = res.optJSONArray("pending_screenshots")
                val pending = buildList {
                    if (arr != null) for (i in 0 until arr.length()) {
                        val o = arr.optJSONObject(i) ?: continue
                        add(PendingScreenshotUi(
                            id = o.cleanString("id"),
                            orderId = o.cleanString("order_id"),
                            source = o.cleanString("source"),
                            createdAt = o.cleanString("created_at"),
                            verificationStatus = o.cleanString("verification_status")
                        ))
                    }
                }
                _ui.update { it.copy(stage15 = it.stage15.copy(pendingScreenshots = pending)) }
            } catch (_: Exception) {
                // Keep previous queue; screen shows honest empty state.
            }
        }
    }

    /** OCR a stored checkout screenshot on-device, then verify its fields. */
    fun ocrStoredScreenshot(screenshotId: String, orderId: String) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val bytes = withValidToken {
                    PaynexApi.getScreenshotBytes(_ui.value.baseUrl, it, screenshotId)
                }
                val bitmap = ScreenshotOcr.decodeBitmap(bytes)
                    ?: throw IllegalStateException("Stored screenshot could not be decoded")
                val (_, fields) = ScreenshotOcr.extractFields(bitmap)
                val utr = fields.utr
                if (utr.isNullOrBlank()) {
                    _ui.update { it.copy(loading = false, stage15 = it.stage15.copy(
                        verifyResult = "OCR found no 12-digit UTR in this screenshot — " +
                            "review manually, not confirmed")) }
                    return@launch
                }
                _ui.update { it.copy(loading = false) }
                submitVerifyPayment(orderId, utr, fields.amountMinor, fields, screenshotId)
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, stage15 = it.stage15.copy(
                    verifyResult = "Screenshot OCR failed: ${e.message ?: "network"}")) }
            }
        }
    }

    /** Create a ₹1 merchant test intent; screen launches it in a UPI app. */
    fun merchantTestIntent() {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val res = withValidToken {
                    PaynexApi.postMerchantIntentTest(_ui.value.baseUrl, it, 100)
                }
                _ui.update { it.copy(loading = false, stage15 = it.stage15.copy(
                    merchantTestIntent = res.cleanString("upi_intent"),
                    merchantStatusText = "Test intent created (₹1). Pay from a different " +
                        "account/app, then mark the result below.")) }
            } catch (e: Exception) {
                // Offline fallback: build locally from saved merchant config.
                val st = _ui.value.settings
                val local = runCatching {
                    if (st.merchantModeActive) {
                        VerifyIntentCore.buildMerchantUpiIntent(
                            st.merchantVpa, st.merchantName, 100,
                            "PNXTEST" + System.currentTimeMillis().toString().takeLast(10),
                            st.merchantMcc, st.merchantOrgid.ifBlank { null },
                            "PAYNEX merchant test", st.merchantSign.ifBlank { null }
                        )
                    } else {
                        // No business UPI: personal Rs1 intent for the matrix.
                        val upi = _ui.value.profile.upiId
                        require(OwnerCore.isValidUpiId(upi)) { "personal UPI not set" }
                        "upi://pay?pa=" + upi + "&am=1.00&cu=INR"
                    }
                }.getOrNull()
                _ui.update { it.copy(loading = false, stage15 = it.stage15.copy(
                    merchantTestIntent = local ?: "",
                    merchantStatusText = if (local != null)
                        "Server test unavailable (${e.message}); local ₹1 test intent built."
                    else "Test intent failed: ${e.message}")) }
            }
        }
    }

    /** Local matrix records (offline-first; server mirrors them). */
    fun intentTestRecords(): List<VerifyIntentCore.IntentTestRecord> =
        runCatching {
            val arr = org.json.JSONArray(_ui.value.settings.intentTestMatrixJson)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    add(VerifyIntentCore.IntentTestRecord(
                        o.optString("app_package"), o.optString("app_label"),
                        o.optString("status"), o.optLong("at_millis"),
                        o.optString("collection_mode", "personal_qr")))
                }
            }
        }.getOrElse { emptyList() }

    fun learnedAppOrder(): List<String> =
        VerifyIntentCore.recommendedAppOrder(intentTestRecords())

    fun reportMerchantTestResult(
        status: String, appPackage: String = "", appLabel: String = ""
    ) {
        val mode = if (_ui.value.settings.merchantModeActive) {
            "merchant_intent"
        } else "personal_qr"
        if (appPackage.isNotBlank()) {
            updateSettings { cur ->
                val arr = runCatching {
                    org.json.JSONArray(cur.intentTestMatrixJson)
                }.getOrElse { org.json.JSONArray() }
                arr.put(org.json.JSONObject()
                    .put("app_package", appPackage).put("app_label", appLabel)
                    .put("status", status).put("at_millis", System.currentTimeMillis())
                    .put("collection_mode", mode))
                cur.copy(intentTestMatrixJson = arr.toString())
            }
        }
        viewModelScope.launch {
            try {
                withValidToken {
                    PaynexApi.postMerchantIntentTestResult(
                        _ui.value.baseUrl, it, status, appPackage, appLabel, mode)
                }
                updateSettings { it.copy(merchantLastTestStatus = "owner_reported_$status") }
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    merchantStatusText = "Test result saved (owner-reported): $status")) }
            } catch (e: Exception) {
                updateSettings { it.copy(merchantLastTestStatus = "owner_reported_$status") }
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    merchantStatusText = "Test result saved on device: $status " +
                        "(server sync failed: ${e.message})")) }
            }
        }
    }

    fun verifyUtr(utr: String) {
        val clean = utr.trim()
        if (clean.length < 6) {
            _ui.update { it.copy(stage15 = it.stage15.copy(verifyUtrResult = "Enter a valid UTR (at least 6 characters)")) }
            return
        }
        viewModelScope.launch {
            _ui.update { it.copy(loading = true) }
            try {
                val res = withValidToken { PaynexApi.postVerifyUtr(_ui.value.baseUrl, it, clean) }
                val status = res.cleanString("status").ifBlank { res.cleanString("result") }
                val ref = res.cleanString("reference").ifBlank { res.cleanString("order_reference") }
                val text = buildString {
                    append(if (res.optBoolean("found", status.isNotBlank())) "UTR found" else "UTR not found")
                    if (status.isNotBlank()) append(" • $status")
                    if (ref.isNotBlank()) append(" • $ref")
                    if (res.optBoolean("duplicate", false)) append(" • DUPLICATE")
                    append(" • Bank verified: No")
                }
                _ui.update { it.copy(loading = false, stage15 = it.stage15.copy(verifyUtrResult = text)) }
            } catch (e: Exception) {
                // Local fallback: search loaded orders by masked UTR / reference.
                val local = (_ui.value.orders + _ui.value.dashboard.recentOrders)
                    .firstOrNull { it.utrMasked.endsWith(clean.takeLast(4)) || it.reference == clean }
                val text = if (local != null)
                    "Found on device: ${local.reference} • ${local.statusLabel} • ${OwnerCore.formatMinor(local.payableAmountMinor)} (server verify unavailable: ${e.message})"
                else "Not found in loaded orders. Server verify unavailable: ${e.message}"
                _ui.update { it.copy(loading = false, stage15 = it.stage15.copy(verifyUtrResult = text)) }
            }
        }
    }

    /** Manual fallback confirm (happy path is auto-confirm). One tap = owner attestation. */
    fun quickConfirmOrder(orderId: String) = confirmSelectedOrder(orderId, true, "")

    fun quickRejectOrder(orderId: String) = rejectSelectedOrder(orderId, "Rejected by owner")

    fun extendOrder(orderId: String, minutes: Int = 10) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.postExtendOrder(_ui.value.baseUrl, it, orderId, minutes) }
                _ui.update { it.copy(loading = false, infoMessage = "Grace +$minutes min added") }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = "Could not extend: ${e.message}") }
            }
        }
    }

    fun saveDisputeNote(orderId: String, note: String) {
        serverOrLocal("Dispute note",
            local = {
                updateSettings { it.copy(disputeNotes = it.disputeNotes + (orderId to note.trim())) }
                _ui.update { cur -> cur.copy(
                    orders = cur.orders.map { if (it.id == orderId) it.copy(disputeNote = note.trim()) else it },
                    selectedOrder = cur.selectedOrder?.let { if (it.id == orderId) it.copy(disputeNote = note.trim()) else it }
                ) }
            }
        ) { token -> PaynexApi.postDisputeNote(_ui.value.baseUrl, token, orderId, note) }
    }

    fun archiveOrder(orderId: String, archived: Boolean = true) {
        serverOrLocal(if (archived) "Order archived" else "Order unarchived",
            local = {
                updateSettings {
                    it.copy(archivedOrderIds = if (archived) it.archivedOrderIds + orderId
                        else it.archivedOrderIds - orderId)
                }
                _ui.update { cur -> cur.copy(
                    orders = cur.orders.map { if (it.id == orderId) it.copy(archived = archived) else it },
                    selectedOrder = null
                ) }
            }
        ) { token -> PaynexApi.postArchiveOrder(_ui.value.baseUrl, token, orderId, archived) }
    }

    fun archiveAllExpired() {
        val expired = _ui.value.orders.filter { it.status == "expired" && !it.archived }
        if (expired.isEmpty()) { showInfo("No expired orders to archive"); return }
        updateSettings { it.copy(archivedOrderIds = it.archivedOrderIds + expired.map { o -> o.id }) }
        _ui.update { cur -> cur.copy(orders = cur.orders.map {
            if (it.status == "expired") it.copy(archived = true) else it }) }
        viewModelScope.launch {
            var synced = 0
            for (order in expired) {
                runCatching { withValidToken { PaynexApi.postArchiveOrder(_ui.value.baseUrl, it, order.id, true) } }
                    .onSuccess { synced++ }
            }
            showInfo("Archived ${expired.size} expired orders ($synced synced to server)")
        }
    }

    fun acceptOrderFlag(orderId: String, flag: String) {
        serverOrLocal("Flag accepted",
            local = {
                updateSettings { it.copy(acceptedFlags = it.acceptedFlags + "$orderId:$flag") }
                _ui.update { cur -> cur.copy(
                    orders = cur.orders.map {
                        if (it.id == orderId) it.copy(
                            duplicateFlag = if (flag == "duplicate") false else it.duplicateFlag,
                            mismatchFlag = if (flag == "mismatch") false else it.mismatchFlag
                        ) else it
                    },
                    selectedOrder = cur.selectedOrder?.let {
                        if (it.id == orderId) it.copy(
                            duplicateFlag = if (flag == "duplicate") false else it.duplicateFlag,
                            mismatchFlag = if (flag == "mismatch") false else it.mismatchFlag
                        ) else it
                    }
                ) }
            }
        ) { token -> PaynexApi.postAcceptFlag(_ui.value.baseUrl, token, orderId, flag) }
    }

    fun matchUnmatched(unmatchedId: String, orderId: String, local: Boolean) {
        if (local) {
            LocalProofQueue.removeUnmatched(getApplication<Application>(), unmatchedId)
            _ui.update { it.copy(stage15 = it.stage15.copy(
                unmatched = it.stage15.unmatched.filter { u -> u.id != unmatchedId })) }
        }
        viewModelScope.launch {
            try {
                withValidToken { PaynexApi.postUnmatchedMatch(_ui.value.baseUrl, it, unmatchedId, orderId) }
                showInfo("Unmatched payment matched to order")
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(errorMessage = "Match failed: ${e.message}. Confirm the order manually as fallback.") }
            }
        }
    }

    fun dismissUnmatched(unmatchedId: String, local: Boolean) {
        if (local) LocalProofQueue.removeUnmatched(getApplication<Application>(), unmatchedId)
        _ui.update { it.copy(stage15 = it.stage15.copy(
            unmatched = it.stage15.unmatched.filter { u -> u.id != unmatchedId })) }
        if (!local) viewModelScope.launch {
            runCatching { withValidToken { PaynexApi.postUnmatchedDismiss(_ui.value.baseUrl, it, unmatchedId) } }
                .onFailure { _ui.update { cur -> cur.copy(infoMessage = "Dismissed on device; server: ${it.message}") } }
        }
    }

    fun setCustomerFlag(key: String, vip: Boolean?, blocked: Boolean?) {
        serverOrLocal("Customer updated",
            local = {
                updateSettings { settings ->
                    val current = settings.customerFlags[key] ?: (false to false)
                    settings.copy(customerFlags = settings.customerFlags + (key to
                        ((vip ?: current.first) to (blocked ?: current.second))))
                }
                _ui.update { cur -> cur.copy(stage15 = cur.stage15.copy(
                    customers = cur.stage15.customers.map {
                        if (it.key == key) it.copy(vip = vip ?: it.vip, blocked = blocked ?: it.blocked) else it
                    })) }
            }
        ) { token -> PaynexApi.postCustomerFlag(_ui.value.baseUrl, token, key, vip, blocked) }
    }

    /** Owner-entered refund/expense. Stored locally + posted when endpoint exists. */
    fun addManualLedgerEntry(kind: String, amountInput: String, note: String, tagsInput: String) {
        val minor = OwnerCore.parseAmountToMinor(amountInput)
        if (minor == null) { _ui.update { it.copy(errorMessage = "Enter a valid amount") }; return }
        val tags = tagsInput.split(",").map { it.trim() }.filter { it.isNotBlank() }
        val entry = LedgerEntryUi(
            id = "local-" + UUID.randomUUID().toString(),
            orderId = "",
            amountMinor = minor,
            direction = "debit",
            attestedBy = "owner",
            note = note.ifBlank { kind.replaceFirstChar { c -> c.uppercase() } },
            createdAt = java.time.Instant.now().toString(),
            kind = kind,
            tags = tags,
            bankMatched = false
        )
        val arr = try { org.json.JSONArray(_ui.value.settings.localLedgerJson) } catch (_: Exception) { org.json.JSONArray() }
        arr.put(org.json.JSONObject()
            .put("id", entry.id).put("kind", kind).put("amount_minor", minor)
            .put("note", entry.note).put("tags", org.json.JSONArray(tags))
            .put("created_at", entry.createdAt))
        updateSettings { it.copy(localLedgerJson = arr.toString()) }
        _ui.update { it.copy(ledgerEntries = listOf(entry) + it.ledgerEntries) }
        viewModelScope.launch {
            try {
                withValidToken { PaynexApi.postLedgerEntry(_ui.value.baseUrl, it, org.json.JSONObject()
                    .put("kind", kind).put("amount_minor", minor).put("direction", "debit")
                    .put("note", entry.note).put("tags", org.json.JSONArray(tags))) }
                showInfo("${kind.replaceFirstChar { c -> c.uppercase() }} entry saved")
            } catch (e: Exception) {
                showInfo("${kind.replaceFirstChar { c -> c.uppercase() }} saved on device (server: ${e.message})")
            }
        }
    }

    fun localLedgerEntries(): List<LedgerEntryUi> {
        val settings = _ui.value.settings
        return try {
            val arr = org.json.JSONArray(settings.localLedgerJson)
            buildList { for (i in 0 until arr.length()) { val o = arr.getJSONObject(i)
                val id = o.cleanString("id")
                add(LedgerEntryUi(id, "", o.optLong("amount_minor"), "debit", "owner",
                    o.cleanString("note"), o.cleanString("created_at"),
                    kind = o.cleanString("kind", "expense"),
                    tags = settings.entryTags[id] ?: (o.optJSONArray("tags")?.let { t ->
                        buildList { for (j in 0 until t.length()) {
                            val v = OwnerCore.cleanNullableString(t.optString(j, ""))
                            if (v.isNotBlank()) add(v)
                        } }
                    } ?: emptyList()),
                    bankMatched = id in settings.entryBankMatched))
            } }
        } catch (_: Exception) { emptyList() }
    }

    fun toggleBankMatched(entryId: String, matched: Boolean) {
        serverOrLocal(if (matched) "Bank match ticked" else "Bank match removed",
            local = {
                updateSettings {
                    it.copy(entryBankMatched = if (matched) it.entryBankMatched + entryId
                        else it.entryBankMatched - entryId)
                }
                _ui.update { cur -> cur.copy(ledgerEntries = cur.ledgerEntries.map {
                    if (it.id == entryId) it.copy(bankMatched = matched) else it }) }
            }
        ) { token -> PaynexApi.patchLedgerEntry(_ui.value.baseUrl, token, entryId,
            org.json.JSONObject().put("bank_matched", matched)) }
    }

    fun setEntryTags(entryId: String, tagsInput: String) {
        val tags = tagsInput.split(",").map { it.trim() }.filter { it.isNotBlank() }
        serverOrLocal("Tags saved",
            local = {
                updateSettings { it.copy(entryTags = it.entryTags + (entryId to tags)) }
                _ui.update { cur -> cur.copy(ledgerEntries = cur.ledgerEntries.map {
                    if (it.id == entryId) it.copy(tags = tags) else it }) }
            }
        ) { token -> PaynexApi.patchLedgerEntry(_ui.value.baseUrl, token, entryId,
            org.json.JSONObject().put("tags", org.json.JSONArray(tags))) }
    }

    fun deleteLink(linkId: String) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.deletePaymentLink(_ui.value.baseUrl, it, linkId) }
                _ui.update { it.copy(loading = false, infoMessage = "Payment link deleted") }
                refreshAllData()
            } catch (e: Exception) {
                // Fallback: disable on server + hide locally. Honest message.
                runCatching { withValidToken { PaynexApi.disablePaymentLink(_ui.value.baseUrl, it, linkId) } }
                updateSettings { it.copy(hiddenLinkIds = it.hiddenLinkIds + linkId) }
                _ui.update { it.copy(loading = false,
                    paymentLinks = it.paymentLinks.filter { l -> l.id != linkId },
                    infoMessage = "Link disabled & hidden on device (delete endpoint: ${e.message})") }
            }
        }
    }

    fun upgradeLink(linkId: String, extendMinutes: Int?, maxUses: Int?) {
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                val body = org.json.JSONObject()
                if (extendMinutes != null) body.put("extend_minutes", extendMinutes)
                if (maxUses != null) body.put("max_uses", maxUses)
                withValidToken { PaynexApi.patchPaymentLink(_ui.value.baseUrl, it, linkId, body) }
                _ui.update { it.copy(loading = false, infoMessage = "Payment link upgraded") }
                refreshAllData()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = "Link upgrade failed: ${e.message}") }
            }
        }
    }

    fun loadDevices() {
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getDevices(_ui.value.baseUrl, it) }
                val arr = res.optJSONArray("devices") ?: res.optJSONArray("items")
                val devices = arr?.let { a -> buildList { for (i in 0 until a.length()) { val o = a.getJSONObject(i)
                    add(DeviceUi(o.cleanString("id"),
                        o.cleanString("label").ifBlank { o.cleanString("device") }.ifBlank { "Device" },
                        o.cleanString("last_seen_at").ifBlank { o.cleanString("last_seen") },
                        o.optBoolean("current", false))) } } } ?: emptyList()
                _ui.update { it.copy(stage15 = it.stage15.copy(devices = devices, devicesLoaded = true)) }
            } catch (e: Exception) {
                _ui.update { it.copy(stage15 = it.stage15.copy(devicesLoaded = true),
                    infoMessage = "Device list unavailable: ${e.message}") }
            }
        }
    }

    fun revokeDevice(deviceId: String) {
        viewModelScope.launch {
            try {
                withValidToken { PaynexApi.deleteDevice(_ui.value.baseUrl, it, deviceId) }
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    devices = it.stage15.devices.filter { d -> d.id != deviceId }),
                    infoMessage = "Device session revoked") }
            } catch (e: Exception) {
                _ui.update { it.copy(errorMessage = "Revoke failed: ${e.message}") }
            }
        }
    }

    fun loadWebhookLogs() {
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getWebhookLogs(_ui.value.baseUrl, it) }
                val arr = res.optJSONArray("logs") ?: res.optJSONArray("webhook_logs") ?: res.optJSONArray("items")
                val logs = arr?.let { a -> buildList { for (i in 0 until a.length()) { val o = a.getJSONObject(i)
                    add(WebhookLogUi(o.cleanString("delivery_id").ifBlank { o.cleanString("id") },
                        o.cleanString("event").ifBlank { o.cleanString("event_type") },
                        o.cleanString("status"),
                        if (o.has("attempt")) o.optInt("attempt") else o.optInt("attempts"),
                        o.cleanString("created_at"),
                        o.cleanString("error").ifBlank { o.cleanString("detail") })) } } } ?: emptyList()
                _ui.update { it.copy(stage15 = it.stage15.copy(webhookLogs = logs, webhookLogsLoaded = true)) }
            } catch (e: Exception) {
                _ui.update { it.copy(stage15 = it.stage15.copy(webhookLogsLoaded = true),
                    infoMessage = "Webhook logs unavailable: ${e.message}") }
            }
        }
    }

    fun retryWebhookLog(logId: String) {
        viewModelScope.launch {
            try {
                withValidToken { PaynexApi.postWebhookLogRetry(_ui.value.baseUrl, it, logId) }
                showInfo("Webhook retry queued")
                loadWebhookLogs()
            } catch (e: Exception) {
                _ui.update { it.copy(errorMessage = "Retry failed: ${e.message}") }
            }
        }
    }

    fun healthPing() {
        viewModelScope.launch {
            _ui.update { it.copy(stage15 = it.stage15.copy(healthText = "Pinging…")) }
            try {
                val (latency, res) = PaynexApi.pingHealth(_ui.value.baseUrl)
                val status = res.cleanString("status").ifBlank { "ok" }
                val version = res.cleanString("version")
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    healthLatencyMs = latency,
                    healthText = "Healthy • $status • ${latency}ms" + if (version.isNotBlank()) " • v$version" else "")) }
                DiagnosticsLog.log(getApplication<Application>(), "Health ping ${latency}ms $status")
            } catch (e: Exception) {
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    healthLatencyMs = -1, healthText = "Unreachable: ${e.message}")) }
            }
            refreshLocalStage15Counts()
        }
    }

    fun apiPlayground(method: String, path: String, bodyJson: String) {
        viewModelScope.launch {
            _ui.update { it.copy(stage15 = it.stage15.copy(playgroundResult = "Running…")) }
            try {
                val body = if (bodyJson.isBlank()) null else org.json.JSONObject(bodyJson)
                val res = withValidToken { PaynexApi.ownerCall(_ui.value.baseUrl, it, method, path.trim(), body) }
                _ui.update { it.copy(stage15 = it.stage15.copy(playgroundResult = res.toString(2).take(6000))) }
            } catch (e: Exception) {
                _ui.update { it.copy(stage15 = it.stage15.copy(playgroundResult = "Error: ${e.message}")) }
            }
        }
    }

    fun loadIdempotency() {
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getIdempotencyKeys(_ui.value.baseUrl, it) }
                _ui.update { it.copy(stage15 = it.stage15.copy(idempotencyResult = res.toString(2).take(6000))) }
            } catch (e: Exception) {
                val local = DiagnosticsLog.read(getApplication<Application>())
                    .filter { it.contains("idempot", ignoreCase = true) }
                _ui.update { it.copy(stage15 = it.stage15.copy(idempotencyResult =
                    "Server inspector unavailable (${e.message}).\nLocal log lines:\n" +
                        if (local.isEmpty()) "(none yet — create an order/link first)" else local.joinToString("\n"))) }
            }
        }
    }

    private var lastForegroundHealMs = 0L

    /** App-open self-heal: rebind listener + flush queue + pull orders. */
    fun onAppForeground() {
        val app = getApplication<Application>()
        LocalProofWorker.schedulePeriodic(app)
        if (LocalProof.isListenerEnabled(app)) LocalProof.requestRebind(app)
        val now = System.currentTimeMillis()
        if (now - lastForegroundHealMs < 15_000) return
        lastForegroundHealMs = now
        viewModelScope.launch {
            // Flush + server unmatched reconcile: an open Slice/Paytm
            // credit auto-links to the live order on app open.
            val result = LocalProofSender.flush(app, _ui.value.baseUrl)
            if (result.sent > 0 || result.autoConfirmed > 0) {
                DiagnosticsLog.log(
                    app,
                    "LocalProof app-open flush: ${result.sent} sent, " +
                        "${result.autoConfirmed} auto-confirmed " +
                        "(${result.reconciledConfirmed} via reconcile), " +
                        "${result.remaining} queued"
                )
            }
            refreshLocalStage15Counts()
            if (_ui.value.route == AppRoute.Main && accessToken.isNotBlank()) {
                refreshAllData()
            }
        }
    }

    fun syncLocalProof() {
        viewModelScope.launch {
            val result = LocalProofSender.flush(getApplication<Application>(), _ui.value.baseUrl)
            refreshLocalStage15Counts()
            val msg = buildString {
                append("LocalProof sync: ${result.sent} sent")
                if (result.autoConfirmed > 0) append(", ${result.autoConfirmed} auto-confirmed")
                if (result.reconciledConfirmed > 0) {
                    append(" (${result.reconciledConfirmed} unmatched auto-linked)")
                }
                if (result.review > 0) append(", ${result.review} to review")
                append(", ${result.remaining} queued")
                if (result.error != null) append(" • ${result.error}")
            }
            showInfo(msg)
            if (result.sent > 0) refreshAllData()
        }
    }

    /** Test simulator: parse sample text; test-mode evidence is queued marked test. */
    fun runSimulator(appPackage: String, sampleText: String, enqueueTest: Boolean) {
        val settings = _ui.value.settings
        val parsed = Stage15Core.parseCreditNotification(appPackage, "Simulator", sampleText, settings.parserRules)
        if (parsed == null) {
            _ui.update { it.copy(stage15 = it.stage15.copy(simulatorResult =
                "No credit parsed. OTP/debit/non-credit text is rejected by design.")) }
            return
        }
        var note = "Parsed ${OwnerCore.formatMinor(parsed.amountMinor)} • UTR ${Stage15Core.maskUtr(parsed.utr)} • ${appLabelForPackage(appPackage)}"
        if (enqueueTest) {
            LocalProofQueue.enqueue(getApplication<Application>(), org.json.JSONObject()
                .put("amount_minor", parsed.amountMinor).put("utr", parsed.utr)
                .put("app_package", appPackage).put("app_label", appLabelForPackage(appPackage))
                .put("observed_at", java.time.Instant.now().toString())
                .put("source", "test_simulator").put("auto_confirm", settings.autoConfirmEnabled)
                .put("test", true).put("bank_verified", false))
            note += " • queued as TEST evidence (sync to send)"
            refreshLocalStage15Counts()
        }
        DiagnosticsLog.log(getApplication<Application>(), "Simulator: $note")
        _ui.update { it.copy(stage15 = it.stage15.copy(simulatorResult = note)) }
    }

    fun loadLocalProofServerStatus() {
        viewModelScope.launch {
            try {
                val res = withValidToken { PaynexApi.getLocalProofStatus(_ui.value.baseUrl, it) }
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    localProofServerStatus = res.toString(2).take(2000))) }
            } catch (e: Exception) {
                _ui.update { it.copy(stage15 = it.stage15.copy(
                    localProofServerStatus = "Server status unavailable: ${e.message}")) }
            }
        }
    }

    fun clearDiagnostics() {
        DiagnosticsLog.clear(getApplication<Application>())
        refreshLocalStage15Counts()
    }

    fun clearOfflineQueue() {
        LocalProofQueue.clear(getApplication<Application>())
        refreshLocalStage15Counts()
        showInfo("Offline evidence queue cleared")
    }

    /** Encrypted backup payload (settings minus PIN hash; no tokens ever). */
    fun buildBackupJson(): String {
        val settingsJson = _ui.value.settings.toJson().apply { remove("pin_hash") }
        return org.json.JSONObject()
            .put("app", "PAYNEX ONE owner")
            .put("exported_at", java.time.Instant.now().toString())
            .put("settings", settingsJson)
            .toString()
    }

    fun restoreBackupJson(plainJson: String): Boolean {
        return try {
            val obj = org.json.JSONObject(plainJson)
            val settingsObj = obj.optJSONObject("settings") ?: return false
            val restored = OwnerSettings.fromJson(settingsObj)
            // Keep this device's PIN/lock as-is; backup never carries it.
            val merged = restored.copy(
                pinHash = _ui.value.settings.pinHash,
                appLockEnabled = _ui.value.settings.appLockEnabled
            )
            LocalSettingsStore.save(getApplication<Application>(), merged)
            _ui.update { it.copy(settings = merged, infoMessage = "Backup restored") }
            true
        } catch (_: Exception) { false }
    }

    fun makeUpiPrimary(profile: UpiProfileLocal) {
        // Server identity change resets collection_enabled until re-confirmed
        // (existing backend rule), so this goes through profile PATCH and the
        // owner re-confirms on FirstRun setup if the server asks.
        viewModelScope.launch {
            _ui.update { it.copy(loading = true, errorMessage = null) }
            try {
                withValidToken { PaynexApi.patchOwnerProfile(_ui.value.baseUrl, it, profile.upiId, profile.payeeName, true) }
                updateSettings { it.copy(activeUpiProfileId = profile.id) }
                _ui.update { it.copy(loading = false, infoMessage = "Primary UPI updated: ${profile.upiId}") }
                loadProfileAndRoute()
            } catch (e: Exception) {
                _ui.update { it.copy(loading = false, errorMessage = "Could not set primary UPI: ${e.message}") }
            }
        }
    }

    fun saveCheckoutBranding() {
        val s = _ui.value.settings
        serverOrLocal("Checkout branding",
            local = { }
        ) { token ->
            PaynexApi.patchProfileExtras(_ui.value.baseUrl, token, org.json.JSONObject()
                .put("checkout_brand_name", s.checkoutBrandName)
                .put("checkout_brand_color", "#%06X".format(s.checkoutBrandColorArgb and 0xFFFFFF))
                .put("checkout_message", s.checkoutMessage))
        }
    }

    fun saveCapPaiseRules() {
        val s = _ui.value.settings
        serverOrLocal("Cap & paise rules",
            local = { }
        ) { token ->
            PaynexApi.patchProfileExtras(_ui.value.baseUrl, token, org.json.JSONObject().apply {
                if (s.dailyCapMinor > 0) put("daily_cap_minor", s.dailyCapMinor)
                if (s.monthlyCapMinor > 0) put("monthly_cap_minor", s.monthlyCapMinor)
                put("paise_mode", s.paiseMode)
            })
        }
    }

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
        val id = o.cleanString("id")
        val settings = _ui.value.settings
        val status = o.cleanString("status", "pending")
        val confirmSource = o.cleanString("confirmation_source")
            .ifBlank { o.cleanString("confirm_source") }
            .ifBlank { o.cleanString("confirmed_via") }
            .ifBlank { o.cleanString("confirmed_by") }
        val confirmLabel = o.cleanString("confirmation_label")
        return OrderUi(
            id = id,
            reference = o.cleanString("reference").ifBlank { o.cleanString("order_number") },
            payableAmountMinor = if (payable != 0L) payable else o.optLong("amount_minor"),
            status = status,
            note = o.cleanString("note").ifBlank { o.cleanString("description") },
            upiIntent = o.cleanString("upi_intent"),
            upiOpenIntent = o.cleanString("upi_open_intent"),
            utrMasked = o.cleanString("utr_masked"),
            createdAt = o.cleanString("created_at"),
            expiresAt = o.cleanString("expires_at"),
            observedAt = o.cleanString("observed_at"),
            confirmedAt = o.cleanString("confirmed_at"),
            rejectionReason = o.cleanString("rejection_reason"),
            customerName = o.cleanString("customer_name").ifBlank { o.cleanString("customerName") },
            baseAmountMinor = o.optLong("base_amount_minor"),
            offsetPaise = o.optInt("offset_paise"),
            screenshotUrl = o.cleanString("screenshot_url").ifBlank { o.cleanString("proof_url") },
            duplicateFlag = o.optBoolean("duplicate_flag", false) ||
                o.cleanString("review_reason").contains("duplicate", ignoreCase = true),
            mismatchFlag = o.optBoolean("mismatch_flag", false) || o.optBoolean("amount_mismatch", false) ||
                o.cleanString("review_reason").contains("mismatch", ignoreCase = true),
            claimedAmountMinor = o.optLong("claimed_amount_minor"),
            disputeNote = o.cleanString("dispute_note").ifBlank { settings.disputeNotes[id] ?: "" },
            archived = o.optBoolean("archived", false) || id in settings.archivedOrderIds,
            appSource = o.cleanString("app_source").ifBlank { o.cleanString("source_app") },
            mode = o.cleanString("mode", "live"),
            autoConfirmed = o.optBoolean("auto_confirmed", false) ||
                confirmLabel.contains("auto-confirmed", ignoreCase = true) ||
                confirmSource.contains("notification", ignoreCase = true) ||
                confirmSource.contains("localproof", ignoreCase = true) ||
                confirmSource.contains("local_proof", ignoreCase = true) ||
                confirmSource.contains("auto", ignoreCase = true),
            customerRef = o.cleanString("customer_ref"),
            confirmationLabel = confirmLabel,
            collectionMode = o.cleanString("collection_mode", "personal_qr")
                .ifBlank { "personal_qr" }
        )
    }

    private fun parseLedgerEntry(o: org.json.JSONObject): LedgerEntryUi {
        val id = o.cleanString("id")
        val settings = _ui.value.settings
        val serverTags = o.optJSONArray("tags")?.let { arr ->
            buildList { for (i in 0 until arr.length()) {
                val v = OwnerCore.cleanNullableString(arr.optString(i, ""))
                if (v.isNotBlank()) add(v)
            } }
        } ?: emptyList()
        val auto = o.optBoolean("auto_confirmed", false) ||
            o.cleanString("attested_by").contains("notification", ignoreCase = true) ||
            o.cleanString("attested_by").contains("auto", ignoreCase = true)
        return LedgerEntryUi(
            id = id,
            orderId = o.cleanString("order_id"),
            amountMinor = o.optLong("amount_minor"),
            direction = o.cleanString("direction", "credit"),
            attestedBy = o.cleanString("attested_by"),
            note = o.cleanString("note", ""),
            createdAt = o.cleanString("created_at"),
            kind = o.cleanString("kind", "collection"),
            tags = serverTags.ifEmpty { settings.entryTags[id] ?: emptyList() },
            appSource = o.cleanString("app_source").ifBlank { o.cleanString("source_app") },
            // Bank-match auto-ticks for notification-matched auto-confirms.
            bankMatched = o.optBoolean("bank_matched", false) || id in settings.entryBankMatched || auto,
            autoConfirmed = auto
        )
    }
}
