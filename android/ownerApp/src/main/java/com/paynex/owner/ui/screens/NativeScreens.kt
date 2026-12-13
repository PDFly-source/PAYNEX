package com.paynex.owner.ui.screens

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import com.paynex.owner.ui.ModuleRow
import com.paynex.owner.ui.NativeScreen
import com.paynex.owner.ui.PaynexColors
import com.paynex.owner.ui.WorkspaceRoute
import com.paynex.owner.ui.WorkspaceViewModel
import org.json.JSONObject

/**
 * The seven workspace modules that the web console served as separate pages are native
 * screens here. They call the same merchant APIs the web pages called; there is no
 * WebView and no remote HTML anywhere in this file.
 */
@Composable
fun NativeScreenHost(route: WorkspaceRoute, viewModel: WorkspaceViewModel, onOpenModule: (String) -> Unit) {
    var merchantKey by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Header(route)
        when (route.nativeScreen) {
            NativeScreen.MERCHANT_WORKSPACE -> MerchantModuleScreen("/api/v1/analytics", merchantKey, { merchantKey = it }, viewModel, "Merchant-scoped analytics from /api/v1/analytics")
            NativeScreen.PAYMENT_METHODS -> MerchantModuleScreen("/api/v1/merchant/upi", merchantKey, { merchantKey = it }, viewModel, "UPI configuration from /api/v1/merchant/upi")
            NativeScreen.CHECKOUT_STUDIO -> MerchantModuleScreen("/api/v1/merchant/checkout-preferences", merchantKey, { merchantKey = it }, viewModel, "Checkout preferences from /api/v1/merchant/checkout-preferences")
            NativeScreen.PAYMENT_LINKS -> MerchantModuleScreen("/api/v1/payment-links", merchantKey, { merchantKey = it }, viewModel, "Payment links from /api/v1/payment-links")
            NativeScreen.DEVELOPER_WORKSPACE -> DeveloperWorkspace(merchantKey, { merchantKey = it }, viewModel)
            NativeScreen.UPI_COLLECTION -> UpiCollection(route, merchantKey, { merchantKey = it }, onOpenModule)
            NativeScreen.QR_INTENT -> QrIntent()
            null -> UnavailableState(route.backendNote)
        }
    }
}

@Composable
private fun MerchantKeyField(key: String, onKeyChange: (String) -> Unit) {
    OutlinedTextField(
        value = key,
        onValueChange = onKeyChange,
        label = { Text("Merchant API key") },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
    )
}

@Composable
private fun MerchantModuleScreen(
    path: String,
    merchantKey: String,
    onKeyChange: (String) -> Unit,
    viewModel: WorkspaceViewModel,
    caption: String,
) {
    var rows by remember { mutableStateOf<List<ModuleRow>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize()) {
        MerchantKeyField(merchantKey, onKeyChange)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                loading = true
                error = null
                viewModel.merchantRequest(path, merchantKey) { result ->
                    loading = false
                    result.onSuccess { rows = flattenJson(it) }.onFailure { error = it.message }
                }
            }, enabled = merchantKey.isNotBlank() && !loading) { Text("Load") }
            OutlinedButton(onClick = { rows = null; error = null }) { Text("Clear") }
        }
        Spacer(Modifier.height(10.dp))
        Text(caption, fontSize = 10.sp, color = PaynexColors.Muted)
        Spacer(Modifier.height(8.dp))
        when {
            loading -> LoadingState()
            error != null -> FailedState(error!!) { }
            rows == null -> Text("Enter a merchant API key to load this module.", fontSize = 12.sp, color = PaynexColors.Muted)
            rows!!.isEmpty() -> EmptyState()
            else -> KeyValueList(rows!!)
        }
    }
}

@Composable
private fun DeveloperWorkspace(merchantKey: String, onKeyChange: (String) -> Unit, viewModel: WorkspaceViewModel) {
    var rows by remember { mutableStateOf<List<ModuleRow>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val clipboard = LocalClipboardManager.current
    Column(Modifier.fillMaxSize()) {
        MerchantKeyField(merchantKey, onKeyChange)
        Spacer(Modifier.height(8.dp))
        Button(onClick = {
            viewModel.merchantRequest("/api/v1/api-keys", merchantKey) { result ->
                result.onSuccess { rows = flattenJson(it) }.onFailure { error = it.message }
            }
        }, enabled = merchantKey.isNotBlank()) { Text("Load API keys") }
        Spacer(Modifier.height(10.dp))
        Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.PanelDeep)) {
            Column(Modifier.padding(12.dp)) {
                Text("Endpoints", fontSize = 11.sp, color = PaynexColors.Lime)
                listOf(
                    "GET /api/v1/payment-links",
                    "POST /api/v1/payment-links",
                    "GET /api/v1/orders",
                    "GET /api/v1/analytics",
                    "GET /api/v1/api-keys",
                ).forEach { line ->
                    Text(line, fontSize = 11.sp, color = PaynexColors.Ink)
                }
                Spacer(Modifier.height(6.dp))
                OutlinedButton(onClick = { clipboard.setText(AnnotatedString("https://paynex-api.sbn50088.workers.dev/api/v1")) }) {
                    Text("Copy API base")
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        error?.let { Text(it, color = PaynexColors.Danger, fontSize = 12.sp) }
        rows?.let { if (it.isEmpty()) EmptyState() else KeyValueList(it) }
    }
}

@Composable
private fun UpiCollection(route: WorkspaceRoute, merchantKey: String, onKeyChange: (String) -> Unit, onOpenModule: (String) -> Unit) {
    var vpa by remember { mutableStateOf("") }
    var payee by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }
    var reference by remember { mutableStateOf("") }
    var intent by remember { mutableStateOf<String?>(null) }
    val clipboard = LocalClipboardManager.current

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        MerchantKeyField(merchantKey, onKeyChange)
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(vpa, { vpa = it }, label = { Text("Payee VPA") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(payee, { payee = it }, label = { Text("Payee name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            amount, { amount = it }, label = { Text("Amount (INR)") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        )
        OutlinedTextField(reference, { reference = it }, label = { Text("Reference") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(10.dp))
        Button(onClick = {
            val paise = com.paynex.owner.OwnerCore.parseAmountToMinor(amount)
            intent = if (paise == null || !com.paynex.owner.OwnerCore.isValidUpiId(vpa)) null else
                "upi://pay?pa=" + android.net.Uri.encode(vpa.trim()) +
                    "&pn=" + android.net.Uri.encode(payee.trim().ifBlank { "PAYNEX" }) +
                    "&am=" + String.format(java.util.Locale.US, "%.2f", paise / 100.0) +
                    "&cu=INR&tn=" + android.net.Uri.encode(reference.trim().ifBlank { "PAYNEX collection" })
        }, enabled = vpa.isNotBlank() && amount.isNotBlank()) { Text("Build UPI intent") }

        intent?.let { value ->
            Spacer(Modifier.height(10.dp))
            Card(colors = CardDefaults.cardColors(containerColor = PaynexColors.Panel)) {
                Column(Modifier.padding(12.dp)) {
                    Text("UPI intent", fontSize = 11.sp, color = PaynexColors.Lime)
                    Text(value, fontSize = 11.sp, color = PaynexColors.Ink)
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { clipboard.setText(AnnotatedString(value)) }) { Text("Copy") }
                        OutlinedButton(onClick = { onOpenModule("qr-upi-intent") }) { Text("Show QR") }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "The intent is generated on the device. Creating the collection record and confirming the payment stays with the Worker; this screen never marks anything paid.",
                fontSize = 10.sp, color = PaynexColors.Muted,
            )
        }
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun QrIntent() {
    var vpa by remember { mutableStateOf("") }
    var payee by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }
    var bitmap by remember { mutableStateOf<Bitmap?>(null) }
    var message by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        OutlinedTextField(vpa, { vpa = it }, label = { Text("Payee VPA") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(payee, { payee = it }, label = { Text("Payee name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            amount, { amount = it }, label = { Text("Amount (INR)") }, singleLine = true,
            modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        )
        Spacer(Modifier.height(10.dp))
        Button(onClick = {
            val paise = com.paynex.owner.OwnerCore.parseAmountToMinor(amount)
            if (paise == null || !com.paynex.owner.OwnerCore.isValidUpiId(vpa)) {
                message = "Enter a valid VPA and a positive amount."
                bitmap = null
                return@Button
            }
            message = null
            val payload = "upi://pay?pa=" + android.net.Uri.encode(vpa.trim()) +
                "&pn=" + android.net.Uri.encode(payee.trim().ifBlank { "PAYNEX" }) +
                "&am=" + String.format(java.util.Locale.US, "%.2f", paise / 100.0) + "&cu=INR"
            bitmap = runCatching { qr(payload) }.getOrNull()
        }) { Text("Generate QR") }
        Spacer(Modifier.height(12.dp))
        message?.let { Text(it, color = PaynexColors.Danger, fontSize = 12.sp) }
        bitmap?.let {
            Image(bitmap = it.asImageBitmap(), contentDescription = "UPI QR code", modifier = Modifier.fillMaxWidth(0.7f))
            Spacer(Modifier.height(8.dp))
            Text("Scan with any UPI app. A scan proves nothing about payment: status stays pending until the Worker verifies it.", fontSize = 10.sp, color = PaynexColors.Muted)
        }
    }
}

private fun qr(payload: String): Bitmap {
    val size = 640
    val matrix = QRCodeWriter().encode(payload, BarcodeFormat.QR_CODE, size, size)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    for (x in 0 until size) {
        for (y in 0 until size) {
            bitmap.setPixel(x, y, if (matrix[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
        }
    }
    return bitmap
}

private fun flattenJson(json: JSONObject): List<ModuleRow> {
    val rows = mutableListOf<ModuleRow>()
    val keys = json.keys()
    while (keys.hasNext()) {
        val key = keys.next()
        val value = json.opt(key)
        if (value is org.json.JSONArray) {
            rows += ModuleRow(key.replace('_', ' '), "${value.length()} records")
        } else if (value is JSONObject) {
            val inner = value.keys()
            while (inner.hasNext()) {
                val child = inner.next()
                rows += ModuleRow("$key · ${child.replace('_', ' ')}", value.opt(child)?.toString().orEmpty().take(60))
            }
        } else {
            rows += ModuleRow(key.replace('_', ' '), value?.toString().orEmpty().take(60))
        }
    }
    return rows
}
