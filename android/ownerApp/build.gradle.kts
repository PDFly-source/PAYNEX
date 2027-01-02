plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.paynex.owner"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.paynex.owner"
        minSdk = 26
        targetSdk = 36
        versionCode = 7
        versionName = "1.0.0-stage1"
    }

    signingConfigs {
        getByName("debug") {
            // Stage-1.5: pin debug signing to the CI secret keystore when
            // PAYNEX_DEBUG_KEYSTORE_PATH is set. Without an explicit config
            // AGP resolves the debug keystore under the Android prefs root
            // ($XDG_CONFIG_HOME/.android on Linux CI), NOT $HOME/.android
            // where the workflow decoded the secret (keytool B2:FA... vs
            // apksigner a2f121...). Local builds without the env var keep the
            // AGP default behaviour.
            val ciKeystore = System.getenv("PAYNEX_DEBUG_KEYSTORE_PATH")
                ?: System.getenv("HOME")?.let { "$it/.android/debug.keystore" }
                    ?.takeIf { file(it).exists() }
            if (!ciKeystore.isNullOrBlank()) {
                storeFile = file(ciKeystore)
                storePassword = System.getenv("PAYNEX_DEBUG_KEYSTORE_PASS") ?: "android"
                keyAlias = System.getenv("PAYNEX_DEBUG_KEY_ALIAS") ?: "androiddebugkey"
                keyPassword = System.getenv("PAYNEX_DEBUG_KEY_PASS") ?: "android"
            }
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.02.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.animation:animation")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.10.1")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.0")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("com.google.zxing:core:3.5.3")
    implementation("androidx.biometric:biometric:1.1.0")
    // Periodic LocalProof flush + listener rebind + unmatched reconcile
    // that survives app close / lock screen / reboot.
    implementation("androidx.work:work-runtime-ktx:2.9.0")
    // On-device OCR for payment screenshots (bundled model, offline).
    implementation("com.google.mlkit:text-recognition:16.0.1")
    // On-device merchant QR decode (bundled model, offline).
    implementation("com.google.mlkit:barcode-scanning:17.3.0")

    debugImplementation("androidx.compose.ui:ui-tooling")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}
