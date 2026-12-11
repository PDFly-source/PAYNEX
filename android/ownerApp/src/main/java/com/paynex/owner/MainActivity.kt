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
import com.google.zxing.BarcodeFormat
import com.google.zxing.MultiFormatWriter
import kotlin.concurrent.thread

class MainActivity : Activity() {
 private val defaultBase="https://paynex-api.sbn50088.workers.dev"
 private val prefs by lazy { getSharedPreferences("paynex_owner",MODE_PRIVATE) }
 private lateinit var root:LinearLayout; private lateinit var content:LinearLayout
 private lateinit var base:EditText; private lateinit var key:EditText; private lateinit var upi:EditText
 private var current="Overview"; private var summary=JSONObject(); private var upiProfile=JSONObject()
 private val bg=Color.rgb(7,15,30); private val panel=Color.rgb(17,31,53); private val fg=Color.rgb(238,245,255); private val muted=Color.rgb(151,170,194); private val lime=Color.rgb(184,244,119)
 override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);login()}
 private fun d(v:Int)=(v*resources.displayMetrics.density).toInt()
 private fun txt(s:String,size:Float=14f,color:Int=fg,bold:Boolean=false)=TextView(this).apply{text=s;textSize=size;setTextColor(color);if(bold)setTypeface(null,android.graphics.Typeface.BOLD)}
 private fun btn(s:String,run:()->Unit)=Button(this).apply{text=s;isAllCaps=false;setTextColor(bg);backgroundTintList=android.content.res.ColorStateList.valueOf(lime);setOnClickListener{run()}}
 private fun input(h:String,v:String="",secret:Boolean=false)=EditText(this).apply{hint=h;setText(v);setSingleLine(true);setTextColor(fg);setHintTextColor(muted);setPadding(d(13),d(12),d(13),d(12));if(secret)inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD}
 private fun login(){
  root=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(24),d(36),d(24),d(24));setBackgroundColor(bg)}
  root.addView(txt("PAYNEX",32f,lime,true));root.addView(txt("ALL-IN-ONE • OWNER WORKSPACE",11f,muted,true))
  root.addView(Space(this).apply{minimumHeight=d(45)})
  root.addView(txt("Connect your PAYNEX workspace",23f,fg,true))
  root.addView(txt("Merchant API keys provide merchant-scoped tools. Admin and cross-merchant actions require the secure PAYNEX owner/admin session.",13f,muted))
  base=input("PAYNEX Worker HTTPS URL",prefs.getString("base",defaultBase)!!)
  key=input("Active API key",SecureStore.decrypt(prefs.getString("key_enc","")),true)
  upi=input("Receiving UPI ID",prefs.getString("upi_id","kr69@ptyes")!!)
  root.addView(base);root.addView(key);root.addView(upi);root.addView(btn("Connect securely"){connect()})
  root.addView(txt("API keys are encrypted locally with Android Keystore. Never share a live key.",11f,muted))
  setContentView(root)
 }
 private fun connect(){
  val b=base.text.toString().trim();val k=key.text.toString().trim()
  OwnerCore.validateHttpsBase(b)?.let{toast(it);return}
  if(k.isBlank()){toast("An active API key is required");return}
  prefs.edit().putString("base",b).putString("key_enc",SecureStore.encrypt(k)).putString("upi_id",upi.text.toString().trim()).apply()
  thread{try{val s=PaynexApi.request(b,"/api/v1/summary",key=k); val u=PaynexApi.request(b,"/api/v1/merchant/upi",key=k);runOnUiThread{summary=s;upiProfile=u;prefs.edit().putLong("auth_at",System.currentTimeMillis()).apply();workspace()}}catch(e:Exception){runOnUiThread{toast(e.message?:"Connection failed")}}}
 }
 private fun workspace(){
  if(OwnerCore.sessionState(prefs.getLong("auth_at",0L),System.currentTimeMillis())!=SessionState.ACTIVE){
   prefs.edit().remove("key_enc").remove("auth_at").apply()
   toast("Local merchant session expired. Reconnect to continue.")
   login();return
  }
  root=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setBackgroundColor(bg)}
  val head=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(18),d(18),d(18),d(10))}
  head.addView(txt("PAYNEX  /  ALL-IN-ONE",20f,lime,true));head.addView(txt("Your payment operations",12f,muted));root.addView(head)
  val nav=HorizontalScrollView(this);val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL}
  listOf("Overview","Collect","Transactions","Links","API Keys","LocalProof","Refunds","Reconcile","Merchants","Admin","Sign out").forEach{n->row.addView(txt(n,12f,if(n==current)lime else muted,true).apply{setPadding(d(12),d(12),d(12),d(12));setOnClickListener{current=n;render()}})}
  nav.addView(row);root.addView(nav)
  val sc=ScrollView(this);content=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(16),d(12),d(16),d(28))};sc.addView(content);root.addView(sc,LinearLayout.LayoutParams(-1,0,1f));setContentView(root);render()
 }
 private fun card(t:String,b:String){val box=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(15),d(14),d(15),d(14));setBackgroundColor(panel);addView(txt(t,12f,muted,true));addView(txt(b,20f,fg,true))};val p=LinearLayout.LayoutParams(-1,-2);p.bottomMargin=d(10);content.addView(box,p)}
 private fun action(t:String,sub:String,run:()->Unit){val box=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;setPadding(d(14),d(13),d(14),d(13));setBackgroundColor(panel);addView(txt(t,15f,fg,true));addView(txt(sub,11f,muted));setOnClickListener{run()}};val p=LinearLayout.LayoutParams(-1,-2);p.bottomMargin=d(8);content.addView(box,p)}
 private fun render(){
  content.removeAllViews();content.addView(txt(current,25f,fg,true));content.addView(txt("Connected workspace • live Worker data",11f,muted))
  when(current){
   "Overview"->{val tx=summary.optJSONObject("transactions")?:JSONObject();val links=summary.optJSONObject("payment_links")?:JSONObject();card("VERIFIED COLLECTION",money(tx.optLong("verified_volume_minor")));card("TRANSACTIONS",tx.optInt("total").toString()+" total • "+tx.optInt("verified")+" verified • "+tx.optInt("pending")+" pending");card("PAYMENT LINKS",links.optInt("total").toString()+" total • "+links.optInt("active")+" active");action("Payment collection","UPI QR, intent and hosted links"){current="Collect";render()};action("Transactions","Payment state monitoring"){current="Transactions";render()};action("LocalProof","Notification observation and device diagnostics"){openLocalProof()};action("Integrations","API keys and sandbox tools"){current="API Keys";render()}}
   "Collect"->collect()
   "Transactions"->load("/api/v1/transactions?limit=50&offset=0")
   "Links"->load("/api/v1/payment-links")
   "API Keys"->keys()
   "LocalProof"->{card("LOCALPROOF","Consent-based device observation, encrypted queue and diagnostics.");action("Open LocalProof console","Runs inside this PAYNEX app. No companion APK required."){openLocalProof()}}
   "Refunds"->{card("REFUND CONTROL","Submit refund requests for verified transactions. Approval is not a money movement; settlement requires an authorised provider result.");load("/api/v1/refunds")}
   "Reconcile"->{card("RECONCILIATION","Global reconciliation cases require the secure owner/admin session. UTR or screenshot alone is not bank confirmation.");action("Owner session required","Merchant API key cannot access global reconciliation"){login()}}
   "Sign out"->{card("SIGN OUT","Clears the locally encrypted API key and returns to secure sign-in.");action("Sign out of this device","Clear the local session now"){prefs.edit().remove("key_enc").remove("auth_at").apply();summary=JSONObject();upiProfile=JSONObject();current="Overview";login()}}
   "Merchants","Admin"->{card("OWNER SESSION REQUIRED","A merchant API key cannot access admin or cross-merchant records. Use PAYNEX secure owner/admin authentication.");action("Reconnect","Return to secure sign-in"){login()}}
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
 private fun baseUrl()=prefs.getString("base",defaultBase)!!
 private fun apiKey()=SecureStore.decrypt(prefs.getString("key_enc",""))
 private fun money(v:Long)=OwnerCore.formatMinor(v)
 private fun toast(s:String)=Toast.makeText(this,s,Toast.LENGTH_LONG).show()
}
