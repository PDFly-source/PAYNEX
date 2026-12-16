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
        versionCode = 8
        versionName = "1.0.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    // Release signing. The keystore is never committed: CI decodes it from an
    // encrypted repository secret into a temporary file and passes its path here.
    // Without those variables a release build stays unsigned instead of silently
    // falling back to the debug key.
    signingConfigs {
        create("release") {
            val storePath = System.getenv("PAYNEX_RELEASE_KEYSTORE_FILE")
            if (!storePath.isNullOrBlank() && file(storePath).exists()) {
                storeFile = file(storePath)
                storePassword = System.getenv("PAYNEX_RELEASE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("PAYNEX_RELEASE_KEY_ALIAS")
                keyPassword = System.getenv("PAYNEX_RELEASE_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            isShrinkResources = false
            isDebuggable = false
            val storePath = System.getenv("PAYNEX_RELEASE_KEYSTORE_FILE")
            if (!storePath.isNullOrBlank() && file(storePath).exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures { compose = true }

    // Compile LocalProof into the Owner application. This produces one APK and one
    // applicationId while preserving the LocalProof package namespace and resources.
    sourceSets {
        getByName("main") {
            java.srcDir("../app/src/main/java")
            res.srcDir("../app/src/main/res")
        }
        getByName("test") {
            java.srcDir("../app/src/test/java")
        }
    }
}
dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.05.00"))
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.navigation:navigation-compose:2.9.0")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.0")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.google.zxing:core:3.5.3")
    testImplementation("junit:junit:4.13.2")
    // Android's mockable android.jar stubs org.json methods in local JVM tests.
    // Use the real JSON implementation so parser/filter tests execute instead of throwing "not mocked".
    testImplementation("org.json:json:20240303")
}
