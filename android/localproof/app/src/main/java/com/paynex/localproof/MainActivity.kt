package com.paynex.localproof

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import android.text.InputType

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs = getSharedPreferences("localproof", MODE_PRIVATE)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(28, 36, 28, 24) }
        root.addView(TextView(this).apply { text = "PAYNEX LocalProof"; textSize = 24f })
        root.addView(TextView(this).apply {
            text = "Observes selected UPI/bank notifications only. This is NOT bank confirmation and cannot activate subscriptions."
            textSize = 14f
        })
        val base = EditText(this).apply { hint = "PAYNEX API base URL (https://...)"; setText(prefs.getString("base_url", "")); setSingleLine(true) }
        val apiKey = EditText(this).apply { hint = "Merchant API key"; setText(SecureStore.get(this@MainActivity, "merchant_api_key") ?: ""); setSingleLine(true); inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD }
        val label = EditText(this).apply { hint = "Device label"; setText(prefs.getString("label", "Android 16 phone")); setSingleLine(true) }
        val packages = EditText(this).apply {
            hint = "Allowed app package IDs (comma-separated)"
            setText(prefs.getString("allowed_packages", "com.google.android.apps.nbu.paisa.user,com.phonepe.app,net.one97.paytm,in.org.npci.upiapp"))
            minLines = 2
        }
        root.addView(base); root.addView(apiKey); root.addView(label); root.addView(packages)
        root.addView(Button(this).apply {
            text = "Save settings and register this device"
            setOnClickListener {
                val url = base.text.toString().trim().trimEnd('/')
                val key = apiKey.text.toString().trim()
                if (!url.startsWith("https://") || key.isBlank()) {
                    Toast.makeText(this@MainActivity, "HTTPS API URL and merchant API key are required", Toast.LENGTH_LONG).show(); return@setOnClickListener
                }
                prefs.edit().putString("base_url", url).putString("label", label.text.toString()).putString("allowed_packages", packages.text.toString()).apply()
                SecureStore.put(this@MainActivity, "merchant_api_key", key)
                Thread {
                    try { LocalProofClient.register(this@MainActivity); runOnUiThread { Toast.makeText(this@MainActivity, "Device registered. Enable notification access to observe selected apps.", Toast.LENGTH_LONG).show() } }
                    catch (e: Exception) { runOnUiThread { Toast.makeText(this@MainActivity, "Registration failed: ${e.message}", Toast.LENGTH_LONG).show() } }
                }.start()
            }
        })
        root.addView(Button(this).apply {
            text = "Open notification access settings"
            setOnClickListener { startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
        })
        root.addView(TextView(this).apply {
            text = "Only package IDs entered above are observed. Defaults: Google Pay India, PhonePe, Paytm and BHIM. Add other bank-app package IDs only after confirming them from Android App info. Notification access is optional and can be revoked in Android Settings."
            textSize = 13f
        })
        setContentView(root)
    }
}
