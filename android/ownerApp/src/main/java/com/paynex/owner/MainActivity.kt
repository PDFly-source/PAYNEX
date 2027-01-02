package com.paynex.owner

import android.os.Bundle
import androidx.fragment.app.FragmentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.NoCredentialException
import androidx.lifecycle.lifecycleScope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.paynex.owner.ui.components.AuroraBackground
import com.paynex.owner.ui.components.OwnerTab
import com.paynex.owner.ui.components.PaynexBottomBar
import com.paynex.owner.ui.components.PaynexGlassHeader
import com.paynex.owner.ui.screens.*
import com.paynex.owner.ui.theme.LocalPaynexColors
import com.paynex.owner.ui.theme.PaynexTheme
import kotlinx.coroutines.launch

class MainActivity : FragmentActivity() {
    private val vm: OwnerViewModel by viewModels()
    private var openCollectQr: Boolean = false

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(PaynexWidgetProvider.EXTRA_OPEN_COLLECT_QR, false)) {
            openCollectQr = true
        }
    }

    override fun onResume() {
        super.onResume()
        // Self-heal on every app open: rebind the notification listener
        // (APK updates silently unbind it), flush queued evidence, and
        // pull fresh order status so a confirmed order shows confirmed.
        vm.onAppForeground()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        LocalProofWorker.schedulePeriodic(applicationContext)
        enableEdgeToEdge()
        openCollectQr = intent?.getBooleanExtra(PaynexWidgetProvider.EXTRA_OPEN_COLLECT_QR, false) == true
        setContent {
            val state by vm.ui.collectAsState()
            PaynexTheme(
                darkTheme = state.darkTheme,
                amoled = state.settings.amoled,
                accentArgb = state.settings.accentArgb,
                glassIntensity = state.settings.glassIntensity
            ) {
                PaynexOwnerApp(
                    state = state,
                    vm = vm,
                    openCollectQr = openCollectQr,
                    onGoogleSignIn = { startGoogleSignIn(state.googleClientId) }
                )
            }
        }
    }

    private fun startGoogleSignIn(clientId: String) {
        if (!vm.beginGoogleSignIn()) return
        if (clientId.isBlank()) {
            vm.clearMessages()
            lifecycleScope.launch {
                try {
                    val cfg = PaynexApi.getPublicConfig(vm.ui.value.baseUrl)
                    val cid = OwnerCore.cleanNullableString(cfg.optString("native_google_client_id", ""))
                    if (cid.isBlank()) {
                        vm.reportError("Google Sign-In is not configured on this server (missing native_google_client_id). Use Admin Key fallback.")
                    } else {
                        launchCredentialManager(cid)
                    }
                } catch (e: Exception) {
                    vm.reportError(e.message ?: "Failed to load server auth configuration")
                }
            }
            return
        }
        launchCredentialManager(clientId)
    }

    private fun launchCredentialManager(clientId: String) {
        lifecycleScope.launch {
            try {
                val nonce = vm.requestGoogleNonce()
                val credentialManager = CredentialManager.create(this@MainActivity)
                val googleIdOption = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(clientId)
                    .setNonce(nonce)
                    .build()
                val cred = try {
                    credentialManager.getCredential(
                        this@MainActivity,
                        GetCredentialRequest.Builder().addCredentialOption(googleIdOption).build()
                    ).credential
                } catch (e: NoCredentialException) {
                    // Bottom-sheet flow found no credential (new SHA-1 still
                    // propagating, or no previously authorized account).
                    // Fall back to the explicit Sign in with Google button
                    // flow, which always shows the account picker.
                    val signInOption = GetSignInWithGoogleOption.Builder(clientId)
                        .setNonce(nonce)
                        .build()
                    credentialManager.getCredential(
                        this@MainActivity,
                        GetCredentialRequest.Builder().addCredentialOption(signInOption).build()
                    ).credential
                }
                if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                    val googleCred = GoogleIdTokenCredential.createFrom(cred.data)
                    vm.completeGoogleSignIn(googleCred.idToken, nonce)
                } else {
                    vm.reportError("Unexpected Google credential type returned")
                }
            } catch (e: NoCredentialException) {
                vm.reportError(
                    "No Google account available for sign-in. Check the owner Google account is signed in on this phone, " +
                        "the Android SHA-1 was saved in Google Cloud, and the owner email is a test user on the OAuth consent screen. " +
                        "Wait a few minutes after saving, then try again."
                )
            } catch (e: Exception) {
                vm.reportError(e.localizedMessage ?: "Google Sign-In failed (${e::class.java.simpleName})")
            }
        }
    }
}

@Composable
private fun PaynexOwnerApp(
    state: OwnerUiState,
    vm: OwnerViewModel,
    openCollectQr: Boolean = false,
    onGoogleSignIn: () -> Unit
) {
    when (state.route) {
        AppRoute.Splash -> SplashScreen()
        AppRoute.Login -> LoginScreen(
            state = state,
            onSelectBaseUrl = vm::setBaseUrl,
            onGoogleSignInClick = onGoogleSignIn,
            onAdminKeySignIn = vm::signInWithAdminKey,
            onClearError = vm::clearMessages
        )
        AppRoute.FirstRunSetup -> FirstRunSetupScreen(
            state = state,
            onConfirm = vm::confirmFirstRunProfile,
            onSignOut = vm::signOut
        )
        AppRoute.Main -> MainShell(state = state, vm = vm, openCollectQr = openCollectQr)
    }
}

@Composable
private fun MainShell(state: OwnerUiState, vm: OwnerViewModel, openCollectQr: Boolean = false) {
    val c = LocalPaynexColors.current
    var currentTab by remember { mutableStateOf(if (openCollectQr) OwnerTab.Collect else OwnerTab.Home) }
    var showGateway by remember { mutableStateOf(false) }
    var section by remember { mutableStateOf<MoreSection?>(null) }
    var unlocked by remember { mutableStateOf(false) }
    val lockRequired = state.settings.appLockEnabled && state.settings.pinHash.isNotBlank() && !unlocked

    LaunchedEffect(openCollectQr) {
        if (openCollectQr) currentTab = OwnerTab.Collect
    }
    // System back from Gateway / sections returns to More instead of leaving the app.
    BackHandler(enabled = showGateway) { showGateway = false }
    BackHandler(enabled = section != null) { section = null }

    if (lockRequired) {
        AppLockGate(state = state, vm = vm, onUnlocked = { unlocked = true })
        return
    }
    val snackbarHost = remember { SnackbarHostState() }

    LaunchedEffect(state.errorMessage, state.infoMessage) {
        val msg = state.errorMessage ?: state.infoMessage
        if (!msg.isNullOrBlank()) {
            snackbarHost.showSnackbar(msg)
            vm.clearMessages()
        }
    }

    AuroraBackground(modifier = Modifier.fillMaxSize()) {
    Scaffold(
        containerColor = androidx.compose.ui.graphics.Color.Transparent,
        snackbarHost = { SnackbarHost(snackbarHost) },
        topBar = {
            Box(modifier = Modifier.statusBarsPadding()) {
                PaynexGlassHeader(
                    title = if (showGateway) "Gateway" else if (section != null) section!!.title else when (currentTab) {
                        OwnerTab.Home -> "PAYNEX ONE"
                        OwnerTab.Collect -> "Collect"
                        OwnerTab.Orders -> "Orders"
                        OwnerTab.Money -> "Money"
                        OwnerTab.More -> "More"
                    },
                    subtitle = "${state.profile.payeeName} • ${state.profile.upiId}"
                )
            }
        },
        bottomBar = {
            PaynexBottomBar(
                currentTab = currentTab,
                onSelect = {
                    showGateway = false
                    section = null
                    currentTab = it
                    vm.selectOrder(null)
                }
            )
        }
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            if (showGateway) {
                GatewayScreen(
                    state = state,
                    onBack = { showGateway = false },
                    onLoad = vm::loadGateway,
                    onSelectApp = vm::selectGatewayApp,
                    onModeChange = vm::setGatewayMode,
                    onCreateApp = vm::createGatewayApp,
                    onCreateKey = vm::createGatewayKey,
                    onRotateKey = vm::rotateGatewayKey,
                    onRevokeKey = vm::revokeGatewayKey,
                    onSaveWebhook = vm::saveGatewayWebhook,
                    onRotateWebhookSecret = vm::rotateGatewayWebhookSecret,
                    onDismissSecret = vm::dismissGatewaySecret,
                    onClearError = vm::clearGatewayError
                )
            } else if (section != null) {
                MoreSectionScreen(
                    section = section!!,
                    state = state,
                    vm = vm,
                    onBack = { section = null },
                    onOpenGateway = { section = null; showGateway = true }
                )
            } else when (currentTab) {
                OwnerTab.Home -> DashboardScreen(
                    state = state,
                    vm = vm,
                    onOpenOrder = { order ->
                        vm.selectOrder(order)
                        currentTab = OwnerTab.Orders
                    },
                    onGoCollect = { currentTab = OwnerTab.Collect },
                    onOpenSection = { section = it }
                )
                OwnerTab.Collect -> CollectScreen(state = state, vm = vm)
                OwnerTab.Orders -> OrdersScreen(
                    state = state,
                    vm = vm,
                    onOpenSection = { section = it }
                )
                OwnerTab.Money -> LedgerScreen(state = state, vm = vm)
                OwnerTab.More -> MoreScreen(
                    state = state,
                    vm = vm,
                    onOpenGateway = { showGateway = true },
                    onOpenSection = { section = it }
                )
            }
        }
        }
    }
}
