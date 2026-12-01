package com.paynex.localproof

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.CheckBox
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var base: EditText
    private lateinit var key: EditText
    private lateinit var packages: EditText
    private lateinit var device: EditText
    private lateinit var status: TextView
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prefs=getSharedPreferences("localproof",MODE_PRIVATE)
        val root=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL; setPadding(32,32,32,32) }
        fun field(hint:String,value:String="",secret:Boolean=false)=EditText(this).apply { this.hint=hint; setText(value); if(secret) inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD }
        root.addView(TextView(this).apply { text="PAYNEX LocalProof\nDevice observation only — not bank verification"; textSize=20f })
        base=field("PAYNEX Worker URL",prefs.getString("base","https://paynex-api.sbn50088.workers.dev")!!)
        key=field("Merchant API key (encrypted with Android Keystore)",SecretStore.decrypt(prefs.getString("api_key_enc","")),true)
        packages=field("Allowed UPI app package names, comma-separated",prefs.getString("packages","")!!)
        device=field("Enrolled device ID",prefs.getString("device_id","")!!)
        listOf(base,key,packages,device).forEach { root.addView(it) }
        status=TextView(this).apply { text="Notification access reads only the app notifications you explicitly allow. Parsing happens locally; only amount/reference metadata, app package, parser version and observation time may be sent. This is NOT bank verification and never marks payments paid."; textSize=14f }
        root.addView(status)
        val consent=CheckBox(this).apply {
            text="I understand the data collection described above and explicitly consent to enable notification observation."
            isChecked=prefs.getBoolean("consent",false)
        }
        root.addView(consent)
        root.addView(Button(this).apply { text="Save settings"; setOnClickListener { save(); toast("Settings saved locally") } })
        root.addView(Button(this).apply { text="Enroll this device"; setOnClickListener { save(); Thread { try { val response=JSONObject(Api.enroll(base.text.toString(),key.text.toString())); runOnUiThread { device.setText(response.getString("device_id")); save(); status.text="Device enrolled. Keep the private key on this phone."; } } catch(e:Exception) { runOnUiThread { status.text=e.message; } } }.start() } })
        root.addView(Button(this).apply { text="Enable notification access"; setOnClickListener {
            if(!consent.isChecked) { status.text="Please read and accept the disclosure first."; return@setOnClickListener }
            prefs.edit().putBoolean("consent",true).apply()
            startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
        } })
        root.addView(Button(this).apply { text="Disconnect (revoke device)"; setOnClickListener { prefs.edit().putBoolean("consent",false).apply(); save(); Thread { try { require(base.text.toString().startsWith("https://",true)) { "Use an HTTPS PAYNEX Worker URL" }; val url=java.net.URL(base.text.toString().trimEnd('/')+"/api/v1/localproof/devices/"+device.text.toString()); val c=url.openConnection() as java.net.HttpURLConnection; c.requestMethod="DELETE"; c.setRequestProperty("Authorization","Bearer "+key.text); val code=c.responseCode; runOnUiThread { status.text=if(code in 200..299) "Device revoked. You can disable notification access in Android Settings." else "Revoke failed: HTTP $code"; }; } catch(e:Exception){runOnUiThread{status.text=e.message}} }.start() } })
        setContentView(root)
    }
    private fun save() {
        val worker=base.text.toString().trim()
        getSharedPreferences("localproof",MODE_PRIVATE).edit()
            .putString("base",worker)
            .putString("api_key_enc",SecretStore.encrypt(key.text.toString()))
            .remove("api_key")
            .putString("packages",packages.text.toString())
            .putString("device_id",device.text.toString().trim()).apply()
    }
    private fun toast(value:String)=Toast.makeText(this,value,Toast.LENGTH_LONG).show()
}
