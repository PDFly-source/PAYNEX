package com.paynex.owner
import android.app.Activity
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.widget.*
import org.json.JSONObject
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.CustomCredential
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import kotlin.concurrent.thread

class MainActivity : androidx.activity.ComponentActivity() {
 private val defaultBase="https://paynex-api.sbn50088.workers.dev"
 private val prefs by lazy { getSharedPreferences("paynex_owner",MODE_PRIVATE) }
 private lateinit var root:LinearLayout; private lateinit var content:LinearLayout
 private lateinit var base:EditText; private lateinit var key:EditText; private lateinit var upi:EditText
 private var current="Overview"; private var summary=JSONObject(); private var upiProfile=JSONObject()
 private val ownerSessionStore by lazy { NativeOwnerSessionStore(this) }
 @Volatile private var ownerAccessToken = ""
 @Volatile private var ownerEmail = ""
 @Volatile private var ownerAuthMethod = ""
 @Volatile private var ownerAccessExpiresAt = 0L
 private var googleClientId = ""
 private var googleChallengeNonce = ""
 private val bg=Color.rgb(7,15,30); private val panel=Color.rgb(17,31,53); private val fg=Color.rgb(238,245,255); private val muted=Color.rgb(151,170,194); private val lime=Color.rgb(184,244,119)
 override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);if(ownerSessionStore.refreshToken().isNotBlank())restoreOwnerSession()else login()}
 private fun d(v:Int)=(v*resources.displayMetrics.density).toInt()
 private fun txt(s:String,size:Float=14f,color:Int=fg,bold:Boolean=false)=TextView(this).apply{text=s;textSize=size;setTextColor(color);if(bold)setTypeface(null,android.graphics.Typeface.BOLD)}
 private fun btn(s:String,run:()->Unit)=Button(this).apply{text=s;isAllCaps=false;setTextColor(bg);backgroundTintList=android.content.res.ColorStateList.valueOf(lime);setOnClickListener{run()}}
 private fun input(h:String,v:String="",secret:Boolean=false)=EditText(this).apply{hint=h;setText(v);setSingleLine(true);setTextColor(fg);setHintTextColor(muted);setPadding(d(13),d(12),d(13),d(12));if(secret)inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD}
 private fun login(){
  val cardBg=Color.rgb(17,28,52); val fieldBg=Color.rgb(10,18,35); val lineC=Color.rgb(38,52,78)
  val okC=Color.rgb(91,227,154); val errC=Color.rgb(255,122,122); val inkC=Color.rgb(11,26,2)
  val scroll=ScrollView(this).apply{
   isFillViewport=true;setBackgroundColor(bg);isVerticalScrollBarEnabled=false
   // Android 15/16 enforces edge-to-edge for targetSdk 35+. Keep login content
   // clear of the status and navigation bars on tall and cutout displays.
   setOnApplyWindowInsetsListener{v,insets->
    v.setPadding(v.paddingLeft,insets.systemWindowInsetTop,v.paddingRight,insets.systemWindowInsetBottom)
    insets
   }
  }
  root=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(20),d(20),d(20),d(28));setBackgroundColor(bg)}
  fun round(color:Int,radius:Int=d(18),stroke:Int=0)=android.graphics.drawable.GradientDrawable().apply{setColor(color);cornerRadius=radius.toFloat();if(stroke!=0)setStroke(d(1),stroke)}
  fun section(title:String,subtitle:String):LinearLayout{
   val box=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(16),d(16),d(16),d(16));background=round(cardBg,d(20),lineC)}
   box.addView(txt(title,11f,lime,true))
   val sub=txt(subtitle,12f,muted);sub.setPadding(0,d(6),0,d(14));box.addView(sub)
   val lp=LinearLayout.LayoutParams(-1,-2);lp.bottomMargin=d(14);root.addView(box,lp);return box
  }
  fun field(parent:LinearLayout,view:EditText){
   view.setPadding(d(14),0,d(14),0);view.textSize=14f;view.minHeight=d(52)
   val lp=LinearLayout.LayoutParams(-1,d(52));lp.bottomMargin=d(10)
   val secret=(view.inputType and android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD)!=0
   if(!secret){view.background=round(fieldBg,d(14),lineC);parent.addView(view,lp);return}
   val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;background=round(fieldBg,d(14),lineC)}
   view.background=null
   row.addView(view,LinearLayout.LayoutParams(0,d(52),1f))
   val toggle=txt("Show",11f,lime,true).apply{setPadding(d(8),0,d(14),0);isClickable=true;setOnClickListener{
    val revealed=(view.inputType and android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD)!=0
    view.inputType=if(revealed) android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD else android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
    view.setSelection(view.text.length);text=if(revealed)"Show" else "Hide"}}
   row.addView(toggle);parent.addView(row,lp)
  }
  fun primary(label:String,parent:LinearLayout,run:()->Unit){
   val b=Button(this).apply{text=label;isAllCaps=false;textSize=14f;setTextColor(inkC);typeface=android.graphics.Typeface.DEFAULT_BOLD;backgroundTintList=android.content.res.ColorStateList.valueOf(lime);minHeight=d(52)}
   val lp=LinearLayout.LayoutParams(-1,d(52));lp.bottomMargin=d(9);parent.addView(b,lp);b.setOnClickListener{run()}
  }
  fun ghost(label:String,parent:LinearLayout,run:()->Unit){
   val b=Button(this).apply{text=label;isAllCaps=false;textSize=14f;setTextColor(fg);backgroundTintList=android.content.res.ColorStateList.valueOf(Color.rgb(14,24,44));minHeight=d(50)}
   val lp=LinearLayout.LayoutParams(-1,d(50));lp.bottomMargin=d(8);parent.addView(b,lp);b.setOnClickListener{run()}
  }
  val brand=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(2),d(6),d(2),d(16))}
  val word=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
  val mark=TextView(this).apply{text="P";textSize=17f;setTextColor(inkC);typeface=android.graphics.Typeface.DEFAULT_BOLD;gravity=Gravity.CENTER;background=round(lime,d(12))}
  word.addView(mark,LinearLayout.LayoutParams(d(34),d(34)))
  word.addView(txt("Paynex",26f,fg,true).apply{setPadding(d(10),0,0,0)})
  brand.addView(word)
  brand.addView(txt("Payments, simplified",12f,muted).apply{setPadding(d(2),d(5),0,0)})
  root.addView(brand)
  val statusRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setPadding(d(2),0,0,d(14))}
  val dot=txt("●",10f,muted);statusRow.addView(dot)
  val serverText=txt("Checking server…",11f,muted).apply{setPadding(d(6),0,0,0)}
  statusRow.addView(serverText);root.addView(statusRow)
  root.addView(txt("Welcome back.",24f,fg,true).apply{setPadding(d(2),0,0,d(4))})
  root.addView(txt("Sign in as the platform owner or connect a merchant workspace.",13f,muted).apply{setPadding(d(2),0,0,d(16))})
  val owner=section("OWNER","Admin key or Google. Merchant keys never unlock Owner controls.")
  base=input("Worker HTTPS endpoint",prefs.getString("base",defaultBase)!!);field(owner,base)
  val adminKey=input("Admin key",secret=true);field(owner,adminKey)
  val remember=CheckBox(this).apply{text="Remember this device";textSize=12f;setTextColor(muted);isChecked=prefs.getBoolean("remember_device",true)}
  owner.addView(remember)
  primary("Unlock with Admin Key",owner){
   val candidate=adminKey.text.toString().trim()
   if(!candidate.matches(Regex("^[0-9a-fA-F]{64}$"))){toast("Enter the provisioned 64-character Admin Key");return@primary}
   val worker=base.text.toString().trim().ifBlank{defaultBase}
   OwnerCore.validateHttpsBase(worker)?.let{toast(it);return@primary}
   thread{try{
    val result=PaynexApi.publicRequest(worker,"/api/native/owner/admin-key-login","POST",JSONObject().put("key",candidate))
    runOnUiThread{adminKey.text.clear();prefs.edit().putString("base",worker).putBoolean("remember_device",remember.isChecked).apply();acceptOwnerSession(result)}
   }catch(e:Exception){
    val msg=if(e is PaynexHttpException) OwnerCore.describeSignInError(e.statusCode,e.message?:"") else "Could not reach the Worker. Check the HTTPS endpoint and network."
    runOnUiThread{adminKey.text.clear();toast(msg)}
   }}
  }
  val google=Button(this).apply{text="Continue with Google";isAllCaps=false;textSize=14f;setTextColor(fg);backgroundTintList=android.content.res.ColorStateList.valueOf(Color.rgb(14,24,44));minHeight=d(50);isEnabled=false;setOnClickListener{nativeGoogleSignIn()}}
  val googleLp=LinearLayout.LayoutParams(-1,d(50));googleLp.bottomMargin=d(8);owner.addView(google,googleLp)
  val googleStatus=txt("Checking Google sign-in configuration…",11f,muted);owner.addView(googleStatus)
  val merchant=section("MERCHANT","Merchant-scoped access for collections, transactions and LocalProof.")
  key=input("Merchant API key",SecureStore.decrypt(prefs.getString("key_enc","")),true)
  upi=input("Receiving UPI ID",prefs.getString("upi_id","")!!)
  field(merchant,key);field(merchant,upi)
  primary("Connect merchant workspace",merchant){connect()}
  val note=txt("Admin keys are never stored on this device. Refresh credentials are encrypted with the Android Keystore.",11f,muted)
  note.setPadding(d(2),d(2),d(2),d(12));root.addView(note)
  root.addView(txt("PAYNEX · v0.6.0 · Private by design",10f,muted,true).apply{gravity=Gravity.CENTER})
  scroll.addView(root);setContentView(scroll)
  val configBase=base.text.toString().trim().ifBlank{defaultBase}
  thread{
   var online=false
   try{PaynexApi.publicRequest(configBase,"/health");online=true}catch(_:Exception){}
   var hasNativeAuth=false; var clientId=""; var source="missing"; var enabled=false
   try{
    val cfg=PaynexApi.publicRequest(configBase,"/api/config")
    val nativeAuth=cfg.optJSONObject("native_auth")
    hasNativeAuth=nativeAuth!=null
    clientId=cfg.optString("native_google_client_id","")
    source=nativeAuth?.optString("google_client_source","missing")?:"missing"
    enabled=nativeAuth?.optBoolean("google_enabled",false)?:false
   }catch(_:Exception){}
   googleClientId=clientId
   val state=OwnerCore.googleAvailability(hasNativeAuth,source,enabled,clientId)
   runOnUiThread{
    dot.setTextColor(if(online)okC else errC)
    serverText.text=if(online)"Server online" else "Server unreachable"
    google.isEnabled=state==OwnerCore.GoogleAvailability.READY
    googleStatus.text=OwnerCore.describeGoogleAvailability(state)
    googleStatus.setTextColor(if(state==OwnerCore.GoogleAvailability.READY)okC else muted)
   }
  }
 }
 private fun nativeGoogleSignIn(){
  if(googleClientId.isBlank()){toast("Google sign-in is not available on this Worker build. Use Admin Key sign-in.");return}
  lifecycleScope.launch{
   try{
    val worker=base.text.toString().trim().ifBlank{defaultBase}
    val challenge=PaynexApi.publicRequest(worker,"/api/native/owner/google-nonce","POST",JSONObject())
    googleChallengeNonce=challenge.optString("nonce","")
    if(googleChallengeNonce.isBlank())throw IllegalStateException("Google sign-in challenge unavailable")
    val option=GetGoogleIdOption.Builder()
     .setServerClientId(googleClientId)
     .setFilterByAuthorizedAccounts(false)
     .setAutoSelectEnabled(false)
     .setNonce(googleChallengeNonce)
     .build()
    val request=GetCredentialRequest.Builder().addCredentialOption(option).build()
    val result=CredentialManager.create(this@MainActivity).getCredential(this@MainActivity,request)
    val credential=result.credential
    if(credential is CustomCredential && credential.type==GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL){
     val token=GoogleIdTokenCredential.createFrom(credential.data).idToken
     thread{
      try{
       val session=PaynexApi.publicRequest(worker,"/api/native/owner/google-login","POST",JSONObject().put("id_token",token).put("nonce",googleChallengeNonce))
       runOnUiThread{acceptOwnerSession(session)}
      }catch(e:Exception){runOnUiThread{toast(e.message?:"Google sign-in exchange failed")}}
     }
    }else toast("Unsupported Google credential")
   }catch(e:GetCredentialException){toast("Google sign-in cancelled or unavailable: "+(e.message?:"credential error"))}
   catch(e:Exception){toast(e.message?:"Google sign-in failed")}
  }
 }
 private fun acceptOwnerSession(session:JSONObject){
  val access=session.optString("access_token","")
  val refresh=session.optString("refresh_token","")
  if(access.isBlank()||refresh.isBlank()){toast("PAYNEX did not issue a valid Owner session");return}
  ownerAccessToken=access
  ownerEmail=session.optString("owner_email","")
  ownerAuthMethod=session.optString("auth_method","")
  ownerAccessExpiresAt=System.currentTimeMillis()+session.optLong("access_expires_in",900L)*1000L
  ownerSessionStore.saveRefreshToken(refresh)
  prefs.edit().putString("base",base.text.toString().trim().ifBlank{defaultBase}).apply()
  current="Overview"
  toast("Secure PAYNEX Owner session established")
  loadOwnerSummary()
 }
 private fun restoreOwnerSession(){
  val refresh=ownerSessionStore.refreshToken()
  if(refresh.isBlank()){login();return}
  val worker=prefs.getString("base",defaultBase)!!
  thread{
   try{
    val session=PaynexApi.publicRequest(worker,"/api/native/owner/refresh","POST",JSONObject().put("refresh_token",refresh))
    runOnUiThread{
     ownerAccessToken=session.optString("access_token","")
     ownerEmail=session.optString("owner_email","")
     ownerAuthMethod=session.optString("auth_method","")
     ownerAccessExpiresAt=System.currentTimeMillis()+session.optLong("access_expires_in",900L)*1000L
     val next=session.optString("refresh_token","")
     if(next.isBlank()){ownerSessionStore.clear();login()}else{ownerSessionStore.saveRefreshToken(next);loadOwnerSummary()}
    }
   }catch(e:Exception){runOnUiThread{ownerSessionStore.clear();ownerAccessToken="";toast("Owner session expired. Sign in again.");login()}}
  }
 }
 private fun loadOwnerSummary(){
  workspace()
  content.removeAllViews()
  content.addView(txt("OWNER SESSION ACTIVE",12f,lime,true))
  content.addView(txt(ownerEmail.ifBlank{"PAYNEX Owner"}+" • "+ownerAuthMethod,13f,muted))
  card("SECURE SESSION","PAYNEX native session • short-lived access token • rotating refresh token")
  action("Open Admin Control Center","Global merchant, security and audit operations"){current="Admin";render()}
  action("Open Merchant Workspace","Connect your merchant API key separately"){current="Merchant";render()}
  action("Open LocalProof","Requires a merchant workspace connection"){current="LocalProof";render()}
 }
 private fun connect(){
  val b=base.text.toString().trim().ifBlank{defaultBase}
  val k=key.text.toString().trim()
  val enteredUpi=upi.text.toString().trim()
  OwnerCore.validateHttpsBase(b)?.let{toast(it);return}
  if(k.isBlank()){toast("An active merchant API key is required");return}
  if(enteredUpi.isNotBlank() && !OwnerCore.isValidUpiId(enteredUpi)){toast("Enter a valid receiving UPI ID, such as name@bank");return}
  toast("Checking merchant credentials…")
  thread{
   try{
    // Verify the key before persisting it. If a UPI ID was entered, save it through
    // the authenticated merchant endpoint and re-read the server's authoritative profile.
    val s=PaynexApi.request(b,"/api/v1/summary",key=k)
    if(enteredUpi.isNotBlank()){
     PaynexApi.request(b,"/api/v1/merchant/upi","POST",k,JSONObject().put("upi_id",enteredUpi).put("account_type","personal"))
    }
    val u=PaynexApi.request(b,"/api/v1/merchant/upi",key=k)
    runOnUiThread{
     summary=s
     upiProfile=u
     prefs.edit().putString("base",b).putString("key_enc",SecureStore.encrypt(k))
      .putString("upi_id",u.optString("upi_id",""))
      .putLong("auth_at",System.currentTimeMillis()).apply()
     current="Merchant"
     toast("Merchant workspace connected securely")
     workspace()
    }
   }catch(e:Exception){
    runOnUiThread{
     val message=if(e is PaynexHttpException) OwnerCore.describeApiError(e.statusCode,e.message?: "")
      else e.message?: "Connection failed. Check the Worker URL and network."
     toast(message)
    }
   }
  }
 }
 private fun workspace(){
  if(ownerAccessToken.isBlank() && OwnerCore.sessionState(prefs.getLong("auth_at",0L),System.currentTimeMillis())!=SessionState.ACTIVE){
   prefs.edit().remove("key_enc").remove("auth_at").apply()
   toast("Local merchant session expired. Reconnect to continue.")
   login();return
  }
  root=LinearLayout(this).apply{
   orientation=LinearLayout.VERTICAL;setBackgroundColor(bg)
   setOnApplyWindowInsetsListener{v,insets->
    v.setPadding(v.paddingLeft,insets.systemWindowInsetTop,v.paddingRight,insets.systemWindowInsetBottom)
    insets
   }
  }
  val head=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(18),d(18),d(18),d(10))}
  head.addView(txt("PAYNEX  /  ALL-IN-ONE",20f,lime,true));head.addView(txt("Your payment operations",12f,muted));root.addView(head)
  val nav=HorizontalScrollView(this);val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
  listOf("Overview","Owner","Collect","Transactions","Orders","Links","Invoices","API Keys","LocalProof","Refunds","Reconcile","Reports","Webhooks","Security","Settings","Merchants","Admin","Sign out").forEach{n->row.addView(txt(n,12f,if(n==current)lime else muted,true).apply{setPadding(d(12),d(12),d(12),d(12));setOnClickListener{current=n;render()}})}
  nav.addView(row);root.addView(nav)
  val sc=ScrollView(this);content=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(16),d(12),d(16),d(28))};sc.addView(content);root.addView(sc,LinearLayout.LayoutParams(-1,0,1f));setContentView(root);render()
 }
 private fun surface(stroke:Int=Color.rgb(42,62,91))=android.graphics.drawable.GradientDrawable().apply{
  setColor(panel);cornerRadius=d(18).toFloat();setStroke(d(1),stroke)
 }
 private fun card(t:String,b:String){
  val box=LinearLayout(this).apply{
   orientation=LinearLayout.VERTICAL;setPadding(d(17),d(16),d(17),d(16));background=surface()
   addView(txt(t,11f,lime,true))
   addView(txt(b,18f,fg,true).apply{setPadding(0,d(7),0,0)})
  }
  val p=LinearLayout.LayoutParams(-1,-2);p.bottomMargin=d(11);content.addView(box,p)
 }
 private fun action(t:String,sub:String,run:()->Unit){
  val box=LinearLayout(this).apply{
   orientation=LinearLayout.VERTICAL;setPadding(d(16),d(15),d(16),d(15));background=surface(Color.rgb(35,55,82))
   addView(txt(t,15f,fg,true))
   addView(txt(sub,12f,muted).apply{setPadding(0,d(5),0,0)})
   isClickable=true;isFocusable=true;setOnClickListener{run()}
  }
  val p=LinearLayout.LayoutParams(-1,-2);p.bottomMargin=d(9);content.addView(box,p)
 }
 private fun render(){
  content.removeAllViews();content.addView(txt(current,25f,fg,true));content.addView(txt("Connected workspace • live Worker data",11f,muted))
  when(current){
   "Overview"->{if(ownerAccessToken.isNotBlank()){card("OWNER SESSION","Authenticated as "+ownerEmail);card("AUTHENTICATION",ownerAuthMethod+" • short-lived access • rotating refresh");action("Admin Control Center","Merchant, audit and security operations"){current="Admin";render()};action("Merchant Workspace","Separate merchant-scoped API key connection"){current="Merchant";render()};action("LocalProof","Consent-based notification observation"){current="LocalProof";render()}}else{val tx=summary.optJSONObject("transactions")?:JSONObject();val links=summary.optJSONObject("payment_links")?:JSONObject();card("VERIFIED COLLECTION",money(tx.optLong("verified_volume_minor")));card("TRANSACTIONS",tx.optInt("total").toString()+" total • "+tx.optInt("verified")+" verified • "+tx.optInt("pending")+" pending");card("PAYMENT LINKS",links.optInt("total").toString()+" total • "+links.optInt("active")+" active");action("Payment collection","UPI QR, intent and hosted links"){current="Collect";render()};action("Transactions","Payment state monitoring"){current="Transactions";render()};action("LocalProof","Notification observation and device diagnostics"){openLocalProof()};action("Integrations","API keys and sandbox tools"){current="API Keys";render()}}}
   "Collect"->collect()
   "Owner"->{if(ownerAccessToken.isBlank()){card("OWNER SESSION REQUIRED","Sign in using native Google or Admin Key authentication.")}else{card("OWNER DASHBOARD","Platform-wide overview and operational controls.");action("Overview metrics","Applications, merchants, transactions and risk totals"){loadOwner("/api/admin/overview")};action("Worker health","Database and environment status"){loadOwner("/api/admin/health")};action("Admin Control Center","Open platform-wide controls"){current="Admin";render()}}}
   "Transactions"->load("/api/v1/transactions?limit=50&offset=0")
   "Orders"->load("/api/v1/orders")
   "Invoices"->{if(ownerAccessToken.isNotBlank())loadOwner("/api/admin/billing/invoices")else load("/api/v1/billing/invoices")}
   "Reports"->load("/api/v1/analytics")
   "Webhooks"->load("/api/v1/webhooks")
   "Security"->{if(ownerAccessToken.isNotBlank()){card("PLATFORM SECURITY","Owner-only session and audit controls.");action("Native and Admin sessions","Review active administrative sessions"){loadOwner("/api/admin/sessions")};action("Platform audit log","Latest platform security and business events"){loadOwner("/api/admin/audit")};action("Verify billing journal","Check journal hash-chain and balanced entries"){loadOwner("/api/admin/billing/journal/verify")}}else{card("MERCHANT SECURITY","Merchant-scoped audit trail and API key controls.");action("Merchant audit log","View this merchant's audit events"){load("/api/v1/audit-logs")};action("API key management","Create, list or revoke merchant API keys"){current="API Keys";render()}}}
   "Settings"->{card("PAYNEX SETTINGS","Worker connection and local app controls.");card("WORKER ENDPOINT",baseUrl());card("MERCHANT CONNECTION",if(apiKey().isBlank())"Not connected" else OwnerCore.maskKey(apiKey()));card("OWNER SESSION",if(ownerAccessToken.isBlank())"Not signed in" else ownerEmail+" • "+ownerAuthMethod);action("Reconnect merchant workspace","Update merchant API key and receiving UPI details"){login()};action("Open LocalProof settings","Consent, notification access and diagnostics"){openLocalProof()};action("Sign out / clear local credentials","Revoke Owner session and clear encrypted credentials"){signOut()}}

   "Links"->load("/api/v1/payment-links")
   "API Keys"->keys()
   "LocalProof"->{card("LOCALPROOF","Consent-based device observation, encrypted queue and diagnostics.");action("Open LocalProof console","Runs inside this PAYNEX app. No companion APK required."){openLocalProof()}}
   "Refunds"->{card("REFUND CONTROL","Submit refund requests for verified transactions. Approval is not a money movement; settlement requires an authorised provider result.");load("/api/v1/refunds")}
   "Reconcile"->{if(ownerAccessToken.isBlank()){card("OWNER SESSION REQUIRED","Sign in with native Google Auth or Admin Key Auth.");action("Sign in",""){login()}}else{card("RECONCILIATION","Global reconciliation requires server-authorized Owner scope. UTR or screenshot alone is not bank confirmation.");action("Verify Owner session","Check current native session"){loadOwner("/api/admin/session")}}}
   "Sign out"->{card("SIGN OUT","Revokes the PAYNEX Owner session and clears this device's encrypted refresh token.");action("Sign out of this device","Revoke session and clear local credentials"){signOut()}}
   "Merchants","Admin"->{if(ownerAccessToken.isBlank()){card("OWNER SESSION REQUIRED","Merchant API keys cannot access global administration.");action("Sign in",""){login()}}else{card("OWNER CONTROL CENTER",ownerEmail+" • "+ownerAuthMethod);action("Platform overview","Key platform totals"){loadOwner("/api/admin/overview")};action("Worker health","Environment and database status"){loadOwner("/api/admin/health")};action("Verify server session","Bearer session check"){loadOwner("/api/admin/session")};action("Merchant applications","Review submitted gateway applications"){loadOwner("/api/admin/applications?status=submitted")};action("Merchant management","Pending merchant approvals"){loadOwner("/api/admin/merchants?status=pending")};action("KYC document review","Review uploaded merchant evidence"){loadOwner("/api/admin/kyc-documents")};action("Mode onboarding","Review merchant UPI and provider modes"){loadOwner("/api/admin/mode-onboarding")};action("Reconciliation cases","Open reconciliation cases"){loadOwner("/api/admin/reconciliation?status=open")};action("Refund approvals","Requested refunds awaiting review"){loadOwner("/api/admin/refunds?status=requested")};action("Risk flags","Open transaction risk alerts"){loadOwner("/api/admin/risk-flags")};action("Platform audit","Recent platform audit events"){loadOwner("/api/admin/audit")};action("Billing invoices","Platform billing invoices"){loadOwner("/api/admin/billing/invoices")};action("Billing journal integrity","Verify journal chain and balances"){loadOwner("/api/admin/billing/journal/verify")};action("Admin sessions","Review and revoke admin sessions"){loadOwner("/api/admin/sessions")}}}
   "Merchant"->{
    val tx=summary.optJSONObject("transactions")?:JSONObject()
    val connected=apiKey().isNotBlank()
    card("MERCHANT WORKSPACE",if(connected)"CONNECTED • LIVE WORKER DATA" else "NOT CONNECTED")
    card("MERCHANT API KEY",OwnerCore.maskKey(apiKey()))
    card("TRANSACTIONS",tx.optInt("total").toString()+" total • "+tx.optInt("pending")+" pending • "+tx.optInt("verified")+" verified")
    card("RECEIVING UPI",upiProfile.optString("upi_id").ifBlank{"Not configured"})
    card("COLLECTION ELIGIBILITY",OwnerCore.collectionEligibilityLine(upiProfile.optString("account_type","personal"),upiProfile.optBoolean("ownership_verified",false),upiProfile.optBoolean("public_collection_eligible",false)))
    action("Collect payments","Create a UPI QR, intent or hosted payment link"){current="Collect";render()}
    action("Transactions and orders","Review merchant-scoped payment activity"){current="Transactions";render()}
    action("API key management","Create, inspect and revoke merchant keys"){current="API Keys";render()}
    action("Reconnect merchant workspace","Verify a new merchant key and optionally save its receiving UPI ID"){login()}
   }
  }
 }
 private fun openLocalProof(){
  val worker=baseUrl();val merchantKey=apiKey()
  if(worker.isBlank()||merchantKey.isBlank()){toast("Connect the PAYNEX workspace first");return}
  // Share the already encrypted Owner credential into LocalProof's own Keystore alias.
  // The raw key exists only in process memory during this hand-off.
  getSharedPreferences("localproof",MODE_PRIVATE).edit()
   .putString("base",worker)
   .putString("api_key_enc",com.paynex.localproof.SecretStore.encrypt(merchantKey))
   .apply()
  startActivity(Intent(this,com.paynex.localproof.MainActivity::class.java))
 }
 private fun collect(){
  content.addView(txt("Direct UPI collection",15f,fg,true));content.addView(txt("Funds go directly to the configured UPI account. UPI app launch is not payment verification.",12f,muted))
  content.addView(txt(OwnerCore.collectionEligibilityLine(upiProfile.optString("account_type","personal"),upiProfile.optBoolean("ownership_verified",false),upiProfile.optBoolean("public_collection_eligible",false)),12f,lime))
  upiProfile.optString("note","").takeIf{it.isNotBlank()}?.let{content.addView(txt(it,11f,muted))}
  val upi=input("Receiving UPI ID",upiProfile.optString("upi_id",""));val amount=input("Amount in INR");val note=input("Payment description");content.addView(upi);content.addView(btn("Save receiving UPI profile"){val v=upi.text.toString().trim();if(!v.contains("@")){toast("Enter valid UPI ID");return@btn};thread{try{val p=PaynexApi.request(baseUrl(),"/api/v1/merchant/upi","POST",apiKey(),JSONObject().put("upi_id",v).put("account_type","personal"));val u=PaynexApi.request(baseUrl(),"/api/v1/merchant/upi",key=apiKey());runOnUiThread{upiProfile=u;toast(p.optString("message","UPI profile saved. Ownership approval reset."));}}catch(e:Exception){runOnUiThread{toast(e.message?:"UPI profile save failed")}}}})
  content.addView(amount);content.addView(note)
  content.addView(btn("Generate UPI QR + open UPI app"){
   val minor=OwnerCore.parseAmountToMinor(amount.text.toString());if(minor==null){toast("Enter a valid amount, up to two decimals");return@btn}
   val receivingUpi=upi.text.toString().trim();if(!OwnerCore.isValidUpiId(receivingUpi)){toast("Enter a valid receiving UPI ID");return@btn}
   val uri=OwnerCore.collectUpiIntent(receivingUpi,upiProfile.optString("business_name","PAYNEX"),minor,note.text.toString()) ?: run{toast("Enter a valid receiving UPI ID and amount");return@btn}
   qr(uri,receivingUpi);val i=Intent(Intent.ACTION_VIEW,Uri.parse(uri));if(i.resolveActivity(packageManager)!=null)startActivity(i)else toast("No UPI app found; scan the QR")
  })
  val title=input("Payment link title");val price=input("Payment link amount INR");content.addView(txt("Hosted payment link",15f,fg,true));content.addView(title);content.addView(price)
  content.addView(btn("Create payment link"){
   val minor=OwnerCore.parseAmountToMinor(price.text.toString());if(title.text.isBlank()||minor==null){toast("Enter a title and a valid amount");return@btn}
   OwnerCore.linkAmountError(minor)?.let{toast(it);return@btn}
   thread{try{val out=PaynexApi.request(baseUrl(),"/api/v1/payment-links","POST",apiKey(),JSONObject().put("title",title.text.toString()).put("amount_minor",minor).put("currency","INR"));runOnUiThread{val link=out.optString("url",out.optString("checkout_url",""));val id=out.optString("id","");card("LINK CREATED",if(link.isNotBlank())link else if(id.isNotBlank())id else out.toString())}}catch(e:Exception){runOnUiThread{toast(e.message?:"Create failed")}}}
  })
 }
 private fun qr(value:String,displayUpi:String){try{val m=MultiFormatWriter().encode(value,BarcodeFormat.QR_CODE,d(240),d(240));val bmp=Bitmap.createBitmap(m.width,m.height,Bitmap.Config.ARGB_8888);for(x in 0 until m.width)for(y in 0 until m.height)bmp.setPixel(x,y,if(m[x,y])Color.BLACK else Color.WHITE);content.addView(ImageView(this).apply{setImageBitmap(bmp);setPadding(d(10),d(10),d(10),d(10));setBackgroundColor(Color.WHITE)},LinearLayout.LayoutParams(d(260),d(260)));content.addView(txt("UPI ID: "+displayUpi+" • "+upiProfile.optString("account_type","personal")+" • "+(if(upiProfile.optBoolean("public_collection_eligible"))"ownership approved" else "private testing only")+" • Pending until independently verified",12f,muted))}catch(e:Exception){toast("QR error: "+e.message)}}
 private fun load(path:String){val wait=txt("Loading…",12f,muted);content.addView(wait);thread{try{val out=PaynexApi.request(baseUrl(),path,key=apiKey());runOnUiThread{content.removeView(wait);content.addView(txt(out.toString(2),12f,fg))}}catch(e:Exception){runOnUiThread{content.removeView(wait);card("UNAVAILABLE",e.message?:"Endpoint not available")}}}}
 private fun keys(){card("API KEY SECURITY","New keys are shown once. Existing plaintext keys cannot be recovered.");val l=input("Key label");content.addView(l);content.addView(btn("Create API key"){thread{try{val o=PaynexApi.request(baseUrl(),"/api/v1/api-keys","POST",apiKey(),JSONObject().put("label",l.text.toString().ifBlank{"Native Owner App"}));runOnUiThread{card("COPY AND STORE THIS KEY NOW",o.toString(2))}}catch(e:Exception){runOnUiThread{toast(e.message?:"Key creation failed")}}}});action("List and revoke keys","Key metadata and revocation"){load("/api/v1/api-keys")};action("Sandbox keys","Limited-access pn_test_ keys"){load("/api/v1/limited/api-keys")}}
 private fun loadOwner(path:String){
  val wait=txt("Loading secure Owner data…",12f,muted);content.addView(wait)
  thread{try{
   if(ownerAccessExpiresAt<=System.currentTimeMillis()+30000L) refreshOwnerSessionBlocking()
   val out=PaynexApi.ownerRequest(baseUrl(),path,token=ownerAccessToken)
   runOnUiThread{content.removeView(wait);content.addView(txt(out.toString(2),12f,fg))}
  }catch(e:Exception){runOnUiThread{content.removeView(wait);card("OWNER REQUEST FAILED",e.message?:"Not authorised");if(e is PaynexHttpException && e.statusCode==401){ownerSessionStore.clear();ownerAccessToken="";login()}}}
  }
 }
 private fun refreshOwnerSessionBlocking(){
  val refresh=ownerSessionStore.refreshToken()
  if(refresh.isBlank())throw IllegalStateException("Owner session expired. Sign in again.")
  val result=PaynexApi.publicRequest(baseUrl(),"/api/native/owner/refresh","POST",JSONObject().put("refresh_token",refresh))
  val access=result.optString("access_token","");val next=result.optString("refresh_token","")
  if(access.isBlank()||next.isBlank())throw IllegalStateException("Invalid refreshed Owner session")
  ownerAccessToken=access
  ownerAccessExpiresAt=System.currentTimeMillis()+result.optLong("access_expires_in",900L)*1000L
  ownerSessionStore.saveRefreshToken(next)
 }
 private fun signOut(){
  val refresh=ownerSessionStore.refreshToken()
  if(refresh.isNotBlank())thread{try{PaynexApi.publicRequest(baseUrl(),"/api/native/owner/logout","POST",JSONObject().put("refresh_token",refresh))}catch(_:Exception){}}
  ownerSessionStore.clear();ownerAccessToken="";ownerEmail="";ownerAuthMethod="";ownerAccessExpiresAt=0L
  getSharedPreferences("localproof",MODE_PRIVATE).edit().remove("api_key_enc").apply()
  prefs.edit().remove("auth_at").remove("key_enc").apply();summary=JSONObject();upiProfile=JSONObject();current="Overview";login()
 }
 private fun baseUrl()=prefs.getString("base",defaultBase)!!
 private fun apiKey()=SecureStore.decrypt(prefs.getString("key_enc",""))
 private fun money(v:Long)=OwnerCore.formatMinor(v)
 private fun toast(s:String)=Toast.makeText(this,s,Toast.LENGTH_LONG).show()
}
