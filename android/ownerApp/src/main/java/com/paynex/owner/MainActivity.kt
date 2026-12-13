package com.paynex.owner

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.lifecycle.viewmodel.compose.viewModel
import com.paynex.owner.ui.PaynexTheme
import com.paynex.owner.ui.WorkspaceApp
import com.paynex.owner.ui.WorkspaceViewModel

/**
 * PAYNEX Owner application entry point.
 *
 * The 60-module Premium Workspace is rendered entirely with Jetpack Compose: there is no
 * WebView, no remote HTML and no web wrapper in this application. LocalProof is compiled
 * into the same APK and opens its own activity from the LocalProof screen.
 */
class MainActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            PaynexTheme {
                val viewModel: WorkspaceViewModel = viewModel()
                WorkspaceApp(viewModel)
            }
        }
    }
}
