package com.paynex.owner.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.paynex.owner.data.ApiException
import com.paynex.owner.data.OwnerSession
import com.paynex.owner.data.PaynexRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** One rendered value in a module screen. */
data class ModuleRow(val label: String, val value: String)

sealed interface ModuleState {
    data object Idle : ModuleState
    data object Loading : ModuleState
    data class Loaded(val rows: List<ModuleRow>, val count: Int) : ModuleState
    data class Failed(val message: String) : ModuleState
    data class Unavailable(val reason: String) : ModuleState
}

data class UiState(
    val session: OwnerSession? = null,
    val googleClientId: String = "",
    val authBusy: Boolean = false,
    val authError: String? = null,
    val modules: Map<String, ModuleState> = emptyMap(),
    val query: String = "",
    val notice: String? = null,
)

class WorkspaceViewModel(application: Application) : AndroidViewModel(application) {

    val repository = PaynexRepository(application)

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            val config = withContext(Dispatchers.IO) { runCatching { repository.publicGet("/api/config") } }
            config.getOrNull()?.let { json ->
                val clientId = json.optString("google_client_id", "")
                if (clientId.isNotBlank()) _state.value = _state.value.copy(googleClientId = clientId)
            }
        }
        // A stored refresh token means the operator does not re-enter credentials on restart.
        if (repository.storedRefreshToken() != null) {
            viewModelScope.launch {
                val renewed = withContext(Dispatchers.IO) { repository.refresh() }
                _state.value = _state.value.copy(session = renewed, authError = if (renewed == null) "Stored session could not be refreshed." else null)
            }
        }
    }

    fun reportAuthError(message: String) {
        _state.value = _state.value.copy(authBusy = false, authError = message)
    }

    fun setQuery(query: String) {
        _state.value = _state.value.copy(query = query)
    }

    fun clearNotice() {
        _state.value = _state.value.copy(notice = null)
    }

    fun signInWithAdminKey(adminKey: String) {
        if (adminKey.isBlank()) return
        _state.value = _state.value.copy(authBusy = true, authError = null)
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { repository.adminKeyLogin(adminKey.trim()) }
            }
            _state.value = result.fold(
                onSuccess = { _state.value.copy(session = it, authBusy = false, authError = null) },
                onFailure = { _state.value.copy(authBusy = false, authError = describe(it)) },
            )
        }
    }

    fun signInWithGoogle(idToken: String, nonce: String) {
        _state.value = _state.value.copy(authBusy = true, authError = null)
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { repository.googleLogin(idToken, nonce) } }
            _state.value = result.fold(
                onSuccess = { _state.value.copy(session = it, authBusy = false, authError = null) },
                onFailure = { _state.value.copy(authBusy = false, authError = describe(it)) },
            )
        }
    }

    fun googleNonce(onReady: (String) -> Unit, onError: (String) -> Unit) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { repository.googleNonce() } }
            result.onSuccess { if (it.isBlank()) onError("Worker returned an empty nonce.") else onReady(it) }
                .onFailure { onError(describe(it)) }
        }
    }

    fun signOut() {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { repository.logout() }
            _state.value = UiState(notice = "Signed out. Session revoked on the Worker.")
        }
    }

    fun refreshSession() {
        viewModelScope.launch {
            val renewed = withContext(Dispatchers.IO) { repository.refresh() }
            _state.value = _state.value.copy(
                session = renewed,
                notice = if (renewed == null) "Refresh failed. Sign in again." else "Session refreshed.",
            )
        }
    }

    /** Loads a module from its real endpoint; native modules manage their own data. */
    fun load(route: WorkspaceRoute, force: Boolean = false) {
        if (route.archetype == ModuleArchetype.NATIVE) return
        val current = _state.value.modules[route.id]
        if (!force && (current is ModuleState.Loading || current is ModuleState.Loaded)) return
        val endpoint = route.endpoint
        if (endpoint == null) {
            setModule(route.id, ModuleState.Unavailable(route.backendNote))
            return
        }
        if (_state.value.session == null) {
            setModule(route.id, ModuleState.Failed("Sign in to load this module."))
            return
        }
        setModule(route.id, ModuleState.Loading)
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { repository.get(endpoint) } }
            _state.value = _state.value.copy(
                modules = _state.value.modules + (route.id to result.fold(
                    onSuccess = { ModuleState.Loaded(rows = flatten(it), count = countOf(it)) },
                    onFailure = { ModuleState.Failed(describe(it)) },
                )),
            )
        }
    }

    fun merchantRequest(path: String, merchantKey: String, onResult: (Result<JSONObject>) -> Unit) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { repository.merchantGet(path, merchantKey) } }
            onResult(result)
        }
    }

    fun merchantSend(path: String, merchantKey: String, body: JSONObject, onResult: (Result<JSONObject>) -> Unit) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) { runCatching { repository.merchantPost(path, merchantKey, body) } }
            onResult(result)
        }
    }

    private fun setModule(id: String, moduleState: ModuleState) {
        _state.value = _state.value.copy(modules = _state.value.modules + (id to moduleState))
    }

    private fun describe(error: Throwable): String = when (error) {
        is ApiException -> if (error.status == 401) "Session not authorised for this module (401)." else "${error.message} (${error.status})"
        else -> error.message ?: "Unexpected error"
    }

    private fun countOf(json: JSONObject): Int = firstArray(json)?.length() ?: json.length()

    private fun firstArray(json: JSONObject): JSONArray? {
        val preferred = listOf("results", "data", "items", "rows")
        for (key in preferred) json.optJSONArray(key)?.let { return it }
        val keys = json.keys()
        while (keys.hasNext()) {
            val value = json.opt(keys.next())
            if (value is JSONArray) return value
        }
        return null
    }

    /** Flattens the first array (or the object itself) into label/value rows for display. */
    private fun flatten(json: JSONObject): List<ModuleRow> {
        val array = firstArray(json)
        if (array != null) {
            val rows = mutableListOf<ModuleRow>()
            for (index in 0 until minOf(array.length(), MAX_ROWS)) {
                val item = array.optJSONObject(index) ?: continue
                val keys = item.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val value = item.opt(key)
                    if (value is JSONArray || value is JSONObject) continue
                    rows += ModuleRow(pretty(key), value?.toString().orEmpty())
                }
            }
            if (rows.isEmpty() && array.length() > 0) rows += ModuleRow("records", array.length().toString())
            return rows
        }
        val rows = mutableListOf<ModuleRow>()
        val keys = json.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val value = json.opt(key)
            rows += ModuleRow(pretty(key), if (value is JSONArray || value is JSONObject) value.toString().take(160) else value?.toString().orEmpty())
        }
        return rows.take(MAX_ROWS * 2)
    }

    private fun pretty(key: String): String =
        key.replace('_', ' ').replaceFirstChar { it.uppercase() }

    private companion object {
        const val MAX_ROWS = 40
    }
}
