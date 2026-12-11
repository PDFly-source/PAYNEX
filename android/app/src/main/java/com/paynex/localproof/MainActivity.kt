package com.paynex.localproof

import com.paynex.owner.R

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import androidx.work.WorkManager

/**
 * PAYNEX LocalProof device console.
 *
 * Visual language mirrors the PAYNEX merchant dashboard: deep navy canvas, lime
 * accent, Manrope headings, DM Sans body copy, glassy cards and pill status chips.
 *
 * Behaviour is unchanged from the previous build: settings live in the same
 * "localproof" preferences, the API key stays encrypted by the Android Keystore,
 * and a notification observation never marks a payment paid.
 */
class MainActivity : Activity() {
    private lateinit var base: EditText
    private lateinit var key: EditText
    private lateinit var packages: EditText
    private lateinit var device: EditText
    private lateinit var status: TextView
    private lateinit var pill: TextView
    private lateinit var consent: CheckBox
    private lateinit var diag: TextView

    private val prefs by lazy { getSharedPreferences("localproof", MODE_PRIVATE) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        base = findViewById(R.id.etBase)
        key = findViewById(R.id.etKey)
        packages = findViewById(R.id.etPackages)
        device = findViewById(R.id.etDevice)
        status = findViewById(R.id.tvStatus)
        pill = findViewById(R.id.tvPill)
        consent = findViewById(R.id.cbConsent)
        diag = findViewById(R.id.tvDiag)

        base.setText(prefs.getString("base", "https://paynex-api.sbn50088.workers.dev"))
        key.setText(SecretStore.decrypt(prefs.getString("api_key_enc", "")))
        packages.setText(prefs.getString("packages", ""))
        device.setText(prefs.getString("device_id", ""))
        consent.isChecked = prefs.getBoolean("consent", false)

        consent.setOnCheckedChangeListener { _, checked ->
            prefs.edit().putBoolean("consent", checked).apply()
            if (!checked) {
                WorkManager.getInstance(this).cancelUniqueWork("localproof-observation-drain")
                ObservationQueue.clear(this)
                status.text = "Consent withdrawn. Pending local observations were discarded."
            } else {
                ObservationDrainWorker.enqueue(this)
            }
            refreshPill()
        }

        findViewById<Button>(R.id.btnSave).setOnClickListener {
            save()
            status.text = getString(R.string.status_ready)
            toast("Settings saved locally")
            refreshPill()
        }

        findViewById<Button>(R.id.btnNotification).setOnClickListener {
            if (!consent.isChecked) {
                status.text = "Please read and accept the disclosure first."
                return@setOnClickListener
            }
            prefs.edit().putBoolean("consent", true).apply()
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        }

        findViewById<Button>(R.id.btnEnroll).setOnClickListener { enroll() }
        findViewById<Button>(R.id.btnRevoke).setOnClickListener { revoke() }
        findViewById<Button>(R.id.btnDiagRefresh).setOnClickListener {
            refreshDiag()
            toast("Diagnostics refreshed")
        }
        findViewById<Button>(R.id.btnDiagCheck).setOnClickListener { checkConnection() }
        findViewById<Button>(R.id.btnBatterySettings).setOnClickListener {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }

        refreshPill()
        refreshDiag()
    }

    override fun onResume() {
        super.onResume()
        refreshPill()
        refreshDiag()
    }

    private fun refreshDiag() {
        diag.text = Diag.snapshot(this)
    }

    private fun checkConnection() {
        val worker = base.text.toString().trim()
        val apiKey = key.text.toString().trim()
        if (!worker.startsWith("https://", true) || apiKey.isBlank()) {
            status.text = "Add the Worker URL and API key first."
            return
        }
        status.text = "Checking the Worker…"
        Thread {
            try {
                val body = Api.devices(worker, apiKey)
                runOnUiThread {
                    status.text = "Worker reachable. " + if (body.contains("\"devices\"")) "Devices listed OK." else "Unexpected response."
                    refreshPill()
                }
            } catch (e: Exception) {
                runOnUiThread { status.text = "Connection failed: " + (e.message ?: e.javaClass.simpleName) }
            }
        }.start()
    }

    private fun enroll() {
        val worker = base.text.toString().trim()
        val apiKey = key.text.toString().trim()
        if (!worker.startsWith("https://", true)) {
            status.text = "Use an HTTPS PAYNEX Worker URL."
            return
        }
        if (apiKey.isBlank()) {
            status.text = "Add the merchant API key before enrolling."
            return
        }
        save()
        status.text = "Enrolling this device with PAYNEX…"
        Thread {
            try {
                val response = JSONObject(Api.enroll(worker, apiKey))
                val id = response.getString("device_id")
                runOnUiThread {
                    device.setText(id)
                    save()
                    status.text = "Device enrolled. The private key stays on this phone; only signed, minimised observations are sent."
                    refreshPill()
                }
            } catch (e: Exception) {
                runOnUiThread { status.text = e.message ?: "Enrollment failed." }
            }
        }.start()
    }

    private fun revoke() {
        val worker = base.text.toString().trim()
        val apiKey = key.text.toString()
        val id = device.text.toString().trim()
        if (id.isBlank()) {
            status.text = "No enrolled device to revoke."
            return
        }
        status.text = "Revoking this device…"
        Thread {
            try {
                require(worker.startsWith("https://", true)) { "Use an HTTPS PAYNEX Worker URL" }
                val url = java.net.URL(worker.trimEnd('/') + "/api/v1/localproof/devices/" + id)
                val connection = url.openConnection() as java.net.HttpURLConnection
                connection.requestMethod = "DELETE"
                connection.setRequestProperty("Authorization", "Bearer " + apiKey)
                val code = connection.responseCode
                connection.disconnect()
                runOnUiThread {
                    if (code in 200..299) {
                        prefs.edit().putBoolean("consent", false).apply()
                        WorkManager.getInstance(this).cancelUniqueWork("localproof-observation-drain")
                        ObservationQueue.clear(this)
                        consent.isChecked = false
                        device.setText("")
                        save()
                        status.text = "Device revoked. You can disable notification access in Android Settings."
                    } else {
                        status.text = "Revoke failed: HTTP $code"
                    }
                    refreshPill()
                }
            } catch (e: Exception) {
                runOnUiThread { status.text = e.message ?: "Revoke failed." }
            }
        }.start()
    }

    private fun refreshPill() {
        val enrolled = device.text.toString().trim().isNotBlank()
        val notified = notificationAccessGranted()
        val label: String
        val accent: Boolean
        when {
            !enrolled -> { label = getString(R.string.pill_not_enrolled); accent = false }
            !consent.isChecked -> { label = getString(R.string.pill_consent_missing); accent = false }
            notified -> { label = getString(R.string.pill_active); accent = true }
            else -> { label = getString(R.string.pill_configured); accent = false }
        }
        pill.text = label
        pill.setTextColor(getColor(if (accent) R.color.paynex_accent else R.color.paynex_muted))
        pill.setCompoundDrawablesWithIntrinsicBounds(
            if (accent) R.drawable.bg_dot else R.drawable.bg_dot_amber, 0, 0, 0
        )
    }

    private fun notificationAccessGranted(): Boolean {
        val enabled = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: return false
        return enabled.split(":").any { it.contains(packageName) }
    }

    private fun save() {
        val worker = base.text.toString().trim()
        prefs.edit()
            .putString("base", worker)
            .putString("api_key_enc", SecretStore.encrypt(key.text.toString()))
            .remove("api_key")
            .putString("packages", packages.text.toString())
            .putString("device_id", device.text.toString().trim())
            .apply()
    }

    private fun toast(value: String) = Toast.makeText(this, value, Toast.LENGTH_LONG).show()
}
