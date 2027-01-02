package com.paynex.owner

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.UUID

/**
 * Owner-local settings + on-device data (presets, UPI profiles, parser rules,
 * customer flags, local ledger extras, diagnostics, LocalProof queue).
 *
 * Storage note: this uses SharedPreferences + app-private files (the app's
 * existing pattern) rather than adding DataStore/Room dependencies, so the
 * build stays on already-resolved artifacts. The queue/diagnostics are
 * file-backed JSON in filesDir; settings are one JSON document in prefs.
 * Session tokens are NOT kept here (see NativeOwnerSessionStore/SecureStore).
 */
data class UpiProfileLocal(val id: String, val label: String, val upiId: String, val payeeName: String) {
    fun toJson(): JSONObject = JSONObject().put("id", id).put("label", label)
        .put("upi_id", upiId).put("payee_name", payeeName)
    companion object {
        fun fromJson(o: JSONObject) = UpiProfileLocal(
            OwnerCore.cleanNullableString(o.optString("id", "")),
            OwnerCore.cleanNullableString(o.optString("label", "")),
            OwnerCore.cleanNullableString(o.optString("upi_id", "")),
            OwnerCore.cleanNullableString(o.optString("payee_name", ""))
        )
    }
}

data class PosPreset(val id: String, val label: String, val amountMinor: Long, val note: String) {
    fun toJson(): JSONObject = JSONObject().put("id", id).put("label", label)
        .put("amount_minor", amountMinor).put("note", note)
    companion object {
        fun fromJson(o: JSONObject) = PosPreset(
            OwnerCore.cleanNullableString(o.optString("id", "")),
            OwnerCore.cleanNullableString(o.optString("label", "")),
            o.optLong("amount_minor"),
            OwnerCore.cleanNullableString(o.optString("note", ""))
        )
    }
}

/**
 * Core bank/UPI apps observed by default. 2027-01-02 13:48 IST: Slice
 * + Paytm credit notifications arrived but the order stayed pending —
 * a saved app list missing the crediting app silently kills
 * auto-confirm, so the core four are the default and are unioned in
 * once by the v3 migration below.
 */
val DEFAULT_LOCAL_PROOF_APPS: Set<String> = setOf(
    "com.google.android.apps.nbu.paisa.user", // Google Pay
    "com.phonepe.app", // PhonePe
    "net.one97.paytm", // Paytm
    "indwin.c3.shareapp" // Slice
)

data class CustomerLocal(
    val key: String,
    val name: String,
    val vip: Boolean,
    val blocked: Boolean,
    val orderCount: Int,
    val totalMinor: Long,
    val lastAt: String
)

data class OwnerSettings(
    val collectionPaused: Boolean = false,
    val dailyTargetMinor: Long = 0L,
    val paiseMode: String = "exact", // exact | unique_offset
    val dailyCapMinor: Long = 0L, // 0 = use server profile cap
    val monthlyCapMinor: Long = 0L,
    val ttsEnabled: Boolean = false,
    val ttsRate: Float = 1.0f,
    val ttsPitch: Float = 1.0f,
    val ttsLanguage: String = "en-IN",
    val amoled: Boolean = false,
    val accentArgb: Long = 0xFF00D0FFL,
    val glassIntensity: Float = 1.0f, // 0.4 .. 1.6
    val homeLayoutOrder: List<String> = DEFAULT_HOME_SECTIONS,
    val homeHiddenSections: Set<String> = emptySet(),
    val checkoutBrandName: String = "",
    val checkoutBrandColorArgb: Long = 0xFF00D0FFL,
    val checkoutMessage: String = "",
    val qrCardTitle: String = "Scan to pay",
    val qrCardFooter: String = "PAYNEX ONE • Personal UPI",
    val qrShowAmount: Boolean = true,
    val receiptTemplate: String = "classic", // classic | minimal | detailed
    val receiptFooter: String = "Bank verified: No.",
    val sandboxMode: Boolean = false,
    val appLockEnabled: Boolean = false,
    val appLockBiometric: Boolean = true,
    val pinHash: String = "",
    // Default ON with Paytm + Slice observing: device evidence showed a
    // saved empty app list / disabled flag silently killed auto-confirm
    // while credit notifications arrived. Android notification-access
    // permission is still the real consent gate (listener hears nothing
    // until the owner grants it).
    val localProofEnabled: Boolean = true,
    val localProofApps: Set<String> = DEFAULT_LOCAL_PROOF_APPS,
    val localProofMigrationV2: Boolean = true,
    val localProofMigrationV3: Boolean = true,
    val localProofPermissionAutoEnabled: Boolean = false,
    val parserRules: List<ParserRule> = emptyList(),
    val presets: List<PosPreset> = emptyList(),
    val upiProfiles: List<UpiProfileLocal> = emptyList(),
    val activeUpiProfileId: String = "",
    val customerFlags: Map<String, Pair<Boolean, Boolean>> = emptyMap(), // key -> vip,blocked
    val archivedOrderIds: Set<String> = emptySet(),
    val disputeNotes: Map<String, String> = emptyMap(),
    val acceptedFlags: Set<String> = emptySet(), // "orderId:duplicate" etc.
    val entryTags: Map<String, List<String>> = emptyMap(),
    val entryBankMatched: Set<String> = emptySet(),
    val hiddenLinkIds: Set<String> = emptySet(),
    val localLedgerJson: String = "[]", // owner-entered refund/expense entries
    val tickerEnabled: Boolean = true,
    // Owner correction: notification-matched payments auto-confirm by default.
    val autoConfirmEnabled: Boolean = true,
    val autoReceiptEnabled: Boolean = true,
    val telegramNotifyEnabled: Boolean = false,
    val telegramChatId: String = "",
    // Screenshot/UTR auto-confirm: ON by default (owner decision),
    // fake-screenshot risk note shown wherever the toggle lives.
    val autoConfirmScreenshotUtrEnabled: Boolean = true,
    // Merchant Intent Mode (verified merchant/business VPA).
    val merchantIntentEnabled: Boolean = false,
    val merchantVpa: String = "",
    val merchantName: String = "",
    val merchantMcc: String = "",
    val merchantOrgid: String = "",
    // Provider-issued only, owner-entered; never generated.
    val merchantSign: String = "",
    // Owner-reported per-app intent tests (JSON array), personal-first.
    val intentTestMatrixJson: String = "[]",
    val merchantProvider: String = "",
    val merchantVerifiedAttested: Boolean = false,
    val merchantLastTestStatus: String = ""
) {
    val merchantConfigured: Boolean
        get() = merchantVpa.isNotBlank() && merchantName.isNotBlank() &&
            merchantMcc.matches(Regex("^\\d{4}$"))
    val merchantModeActive: Boolean
        get() = merchantIntentEnabled && merchantConfigured
    fun activeUpi(serverUpi: String, serverPayee: String): UpiProfileLocal =
        upiProfiles.firstOrNull { it.id == activeUpiProfileId }
            ?: UpiProfileLocal("", "Server profile", serverUpi, serverPayee)

    fun toJson(): JSONObject = JSONObject().apply {
        put("collection_paused", collectionPaused)
        put("daily_target_minor", dailyTargetMinor)
        put("paise_mode", paiseMode)
        put("daily_cap_minor", dailyCapMinor)
        put("monthly_cap_minor", monthlyCapMinor)
        put("tts_enabled", ttsEnabled); put("tts_rate", ttsRate.toDouble())
        put("tts_pitch", ttsPitch.toDouble()); put("tts_language", ttsLanguage)
        put("amoled", amoled); put("accent_argb", accentArgb)
        put("glass_intensity", glassIntensity.toDouble())
        put("home_layout_order", JSONArray(homeLayoutOrder))
        put("home_hidden", JSONArray(homeHiddenSections.toList()))
        put("checkout_brand_name", checkoutBrandName)
        put("checkout_brand_color", checkoutBrandColorArgb)
        put("checkout_message", checkoutMessage)
        put("qr_title", qrCardTitle); put("qr_footer", qrCardFooter); put("qr_show_amount", qrShowAmount)
        put("receipt_template", receiptTemplate); put("receipt_footer", receiptFooter)
        put("sandbox", sandboxMode)
        put("app_lock", appLockEnabled); put("app_lock_biometric", appLockBiometric)
        put("pin_hash", pinHash)
        put("local_proof_enabled", localProofEnabled)
        put("local_proof_apps", JSONArray(localProofApps.toList()))
        put("local_proof_migration_v2", localProofMigrationV2)
        put("local_proof_migration_v3", localProofMigrationV3)
        put("local_proof_permission_auto_enabled", localProofPermissionAutoEnabled)
        put("parser_rules", JSONArray().apply { parserRules.forEach { put(it.toJson()) } })
        put("presets", JSONArray().apply { presets.forEach { put(it.toJson()) } })
        put("upi_profiles", JSONArray().apply { upiProfiles.forEach { put(it.toJson()) } })
        put("active_upi_profile", activeUpiProfileId)
        put("customer_flags", JSONObject().apply {
            customerFlags.forEach { (k, v) -> put(k, JSONObject().put("vip", v.first).put("blocked", v.second)) }
        })
        put("archived_orders", JSONArray(archivedOrderIds.toList()))
        put("dispute_notes", JSONObject(disputeNotes))
        put("accepted_flags", JSONArray(acceptedFlags.toList()))
        put("entry_tags", JSONObject().apply { entryTags.forEach { (k, v) -> put(k, JSONArray(v)) } })
        put("entry_bank_matched", JSONArray(entryBankMatched.toList()))
        put("hidden_links", JSONArray(hiddenLinkIds.toList()))
        put("local_ledger", localLedgerJson)
        put("ticker", tickerEnabled)
        put("auto_confirm", autoConfirmEnabled)
        put("auto_receipt", autoReceiptEnabled)
        put("telegram_notify", telegramNotifyEnabled)
        put("telegram_chat_id", telegramChatId)
        put("auto_confirm_screenshot_utr", autoConfirmScreenshotUtrEnabled)
        put("merchant_intent_enabled", merchantIntentEnabled)
        put("merchant_vpa", merchantVpa); put("merchant_name", merchantName)
        put("merchant_mcc", merchantMcc); put("merchant_orgid", merchantOrgid)
        put("merchant_sign", merchantSign)
        put("intent_test_matrix", intentTestMatrixJson)
        put("merchant_provider", merchantProvider)
        put("merchant_verified_attested", merchantVerifiedAttested)
        put("merchant_last_test_status", merchantLastTestStatus)
    }

    companion object {

        val DEFAULT_HOME_SECTIONS = listOf(
            "hero", "health", "quick_actions", "cap_target", "pending_observed",
            "graph", "ticker", "recent"
        )

        fun fromJson(o: JSONObject): OwnerSettings {
            fun strList(key: String): List<String> {
                val arr = o.optJSONArray(key) ?: return emptyList()
                return buildList {
                    for (i in 0 until arr.length()) {
                        val v = OwnerCore.cleanNullableString(arr.optString(i, ""))
                        if (v.isNotBlank()) add(v)
                    }
                }
            }
            fun strMap(key: String): Map<String, String> {
                val obj = o.optJSONObject(key) ?: return emptyMap()
                return buildMap {
                    obj.keys().forEach { k ->
                        val v = OwnerCore.cleanNullableString(obj.optString(k, ""))
                        if (v.isNotBlank()) put(k, v)
                    }
                }
            }
            val layout = strList("home_layout_order")
                .filter { it in DEFAULT_HOME_SECTIONS }
                .ifEmpty { DEFAULT_HOME_SECTIONS }
            val fullLayout = layout + DEFAULT_HOME_SECTIONS.filter { it !in layout }
            // Migration (device failure 2027-01-02): settings saved by
            // older builds can carry local_proof_enabled=false and an
            // EMPTY local_proof_apps list, so Slice/Paytm credit
            // notifications were ignored and the order stayed pending.
            // Any saved document without the migration marker is
            // upgraded once: Paytm + Slice observing, LocalProof ON.
            // After the marker is saved, the owner's own toggles
            // (including turning everything off) are respected.
            val migrated = o.optBoolean("local_proof_migration_v2", false)
            val migratedV3 = o.optBoolean("local_proof_migration_v3", false)
            val savedApps = strList("local_proof_apps").toSet()
            // v3 (13:48 IST failure): even a v2-migrated document can
            // carry a list missing Slice/Paytm (or LocalProof OFF from
            // an old toggle), so union the core four + enable ONCE.
            // After the v3 marker is saved, owner toggles stick again.
            val localProofApps = if (!migratedV3) savedApps + DEFAULT_LOCAL_PROOF_APPS
                else if (migrated) savedApps
                else savedApps + DEFAULT_LOCAL_PROOF_APPS
            val localProofEnabled = if (!migratedV3) true
                else if (migrated) o.optBoolean("local_proof_enabled", true)
                else true
            return OwnerSettings(
                collectionPaused = o.optBoolean("collection_paused", false),
                dailyTargetMinor = o.optLong("daily_target_minor"),
                paiseMode = OwnerCore.cleanNullableString(o.optString("paise_mode", "exact")).ifBlank { "exact" },
                dailyCapMinor = o.optLong("daily_cap_minor"),
                monthlyCapMinor = o.optLong("monthly_cap_minor"),
                ttsEnabled = o.optBoolean("tts_enabled", false),
                ttsRate = o.optDouble("tts_rate", 1.0).toFloat().coerceIn(0.5f, 2.0f),
                ttsPitch = o.optDouble("tts_pitch", 1.0).toFloat().coerceIn(0.5f, 2.0f),
                ttsLanguage = OwnerCore.cleanNullableString(o.optString("tts_language", "en-IN")).ifBlank { "en-IN" },
                amoled = o.optBoolean("amoled", false),
                accentArgb = o.optLong("accent_argb", 0xFF00D0FFL).let { if (it == 0xFF00CFFFL) 0xFF00D0FFL else it }, // HTML cyan migration
                glassIntensity = o.optDouble("glass_intensity", 1.0).toFloat().coerceIn(0.4f, 1.6f),
                homeLayoutOrder = fullLayout,
                homeHiddenSections = strList("home_hidden").toSet(),
                checkoutBrandName = OwnerCore.cleanNullableString(o.optString("checkout_brand_name", "")),
                checkoutBrandColorArgb = o.optLong("checkout_brand_color", 0xFF00D0FFL),
                checkoutMessage = OwnerCore.cleanNullableString(o.optString("checkout_message", "")),
                qrCardTitle = OwnerCore.cleanNullableString(o.optString("qr_title", "Scan to pay")).ifBlank { "Scan to pay" },
                qrCardFooter = OwnerCore.cleanNullableString(o.optString("qr_footer", "")),
                qrShowAmount = o.optBoolean("qr_show_amount", true),
                receiptTemplate = OwnerCore.cleanNullableString(o.optString("receipt_template", "classic")).ifBlank { "classic" },
                receiptFooter = OwnerCore.cleanNullableString(o.optString("receipt_footer", "")),
                sandboxMode = o.optBoolean("sandbox", false),
                appLockEnabled = o.optBoolean("app_lock", false),
                appLockBiometric = o.optBoolean("app_lock_biometric", true),
                pinHash = OwnerCore.cleanNullableString(o.optString("pin_hash", "")),
                localProofEnabled = localProofEnabled,
                localProofApps = localProofApps,
                localProofMigrationV2 = true,
                localProofMigrationV3 = true,
                localProofPermissionAutoEnabled =
                    o.optBoolean("local_proof_permission_auto_enabled", false),
                parserRules = (o.optJSONArray("parser_rules")?.let { arr ->
                    buildList { for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { add(ParserRule.fromJson(it)) } }
                } ?: emptyList()),
                presets = (o.optJSONArray("presets")?.let { arr ->
                    buildList { for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { add(PosPreset.fromJson(it)) } }
                } ?: emptyList()),
                upiProfiles = (o.optJSONArray("upi_profiles")?.let { arr ->
                    buildList { for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { add(UpiProfileLocal.fromJson(it)) } }
                } ?: emptyList()),
                activeUpiProfileId = OwnerCore.cleanNullableString(o.optString("active_upi_profile", "")),
                customerFlags = (o.optJSONObject("customer_flags")?.let { obj ->
                    buildMap {
                        obj.keys().forEach { k ->
                            val v = obj.optJSONObject(k)
                            if (v != null) put(k, v.optBoolean("vip", false) to v.optBoolean("blocked", false))
                        }
                    }
                } ?: emptyMap()),
                archivedOrderIds = strList("archived_orders").toSet(),
                disputeNotes = strMap("dispute_notes"),
                acceptedFlags = strList("accepted_flags").toSet(),
                entryTags = (o.optJSONObject("entry_tags")?.let { obj ->
                    buildMap {
                        obj.keys().forEach { k ->
                            val arr = obj.optJSONArray(k)
                            if (arr != null) put(k, buildList {
                                for (i in 0 until arr.length()) {
                                    val v = OwnerCore.cleanNullableString(arr.optString(i, ""))
                                    if (v.isNotBlank()) add(v)
                                }
                            })
                        }
                    }
                } ?: emptyMap()),
                entryBankMatched = strList("entry_bank_matched").toSet(),
                hiddenLinkIds = strList("hidden_links").toSet(),
                localLedgerJson = OwnerCore.cleanNullableString(o.optString("local_ledger", "[]")).ifBlank { "[]" },
                tickerEnabled = o.optBoolean("ticker", true),
                autoConfirmEnabled = o.optBoolean("auto_confirm", true),
                autoReceiptEnabled = o.optBoolean("auto_receipt", true),
                telegramNotifyEnabled = o.optBoolean("telegram_notify", false),
                telegramChatId = OwnerCore.cleanNullableString(o.optString("telegram_chat_id", "")),
                autoConfirmScreenshotUtrEnabled =
                    o.optBoolean("auto_confirm_screenshot_utr", true),
                merchantIntentEnabled = o.optBoolean("merchant_intent_enabled", false),
                merchantVpa = OwnerCore.cleanNullableString(o.optString("merchant_vpa", "")),
                merchantName = OwnerCore.cleanNullableString(o.optString("merchant_name", "")),
                merchantMcc = OwnerCore.cleanNullableString(o.optString("merchant_mcc", "")),
                merchantOrgid = OwnerCore.cleanNullableString(o.optString("merchant_orgid", "")),
                merchantSign = OwnerCore.cleanNullableString(o.optString("merchant_sign", "")),
                intentTestMatrixJson =
                    OwnerCore.cleanNullableString(o.optString("intent_test_matrix", "[]"))
                        .ifBlank { "[]" },
                merchantProvider = OwnerCore.cleanNullableString(o.optString("merchant_provider", "")),
                merchantVerifiedAttested = o.optBoolean("merchant_verified_attested", false),
                merchantLastTestStatus =
                    OwnerCore.cleanNullableString(o.optString("merchant_last_test_status", ""))
            )
        }
    }
}

object LocalSettingsStore {
    private const val PREFS = "paynex_stage15_settings"
    private const val KEY = "settings_json"

    fun load(context: Context): OwnerSettings {
        val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null)
        var settings = if (raw.isNullOrBlank()) OwnerSettings() else try {
            OwnerSettings.fromJson(JSONObject(raw))
        } catch (_: Exception) { OwnerSettings() }
        // Persist the one-time migration immediately so the upgraded
        // Paytm + Slice / enabled state survives and later owner
        // toggles are the ones that stick.
        val needsMigrationSave = !raw.isNullOrBlank() && try {
            val doc = JSONObject(raw.orEmpty())
            !doc.optBoolean("local_proof_migration_v2", false) ||
                !doc.optBoolean("local_proof_migration_v3", false)
        } catch (_: Exception) { false }
        if (needsMigrationSave) {
            save(context, settings)
            DiagnosticsLog.log(
                context,
                "LocalProof settings migrated: enabled=${settings.localProofEnabled} " +
                    "apps=${settings.localProofApps.joinToString(",") { appLabelForPackage(it) }}"
            )
        }
        // Granting Android notification access is the owner's consent
        // signal: the first time permission is seen granted, turn
        // LocalProof ON (defaults Paytm + Slice if no apps chosen).
        // Once done, the owner's manual toggle is respected.
        if (!settings.localProofPermissionAutoEnabled &&
            LocalProof.isListenerEnabled(context)
        ) {
            settings = settings.copy(
                localProofEnabled = true,
                localProofApps = settings.localProofApps.ifEmpty {
                    DEFAULT_LOCAL_PROOF_APPS
                },
                localProofPermissionAutoEnabled = true
            )
            save(context, settings)
            DiagnosticsLog.log(
                context,
                "LocalProof auto-enabled (notification permission granted); observing " +
                    settings.localProofApps.joinToString(", ") { appLabelForPackage(it) }
            )
        }
        return settings
    }

    fun save(context: Context, settings: OwnerSettings) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putString(KEY, settings.toJson().toString()).apply()
    }
}

/** Known UPI apps the owner can toggle for LocalProof. Package names only. */
val KNOWN_UPI_APPS: List<Pair<String, String>> = listOf(
    "com.google.android.apps.nbu.paisa.user" to "Google Pay",
    "com.phonepe.app" to "PhonePe",
    "net.one97.paytm" to "Paytm",
    "indwin.c3.shareapp" to "Slice",
    "in.org.npci.upiapp" to "BHIM",
    "in.jfs.jiofinance" to "JioFinance",
    "com.fampay.in" to "FamApp",
    // Real Amazon India package (was com.amazon... which never matched).
    "in.amazon.mShop.android.shopping" to "Amazon Pay",
    "com.mobikwik_new" to "MobiKwik",
    "com.freecharge.android" to "Freecharge",
    "com.whatsapp" to "WhatsApp Pay"
)

fun appLabelForPackage(pkg: String): String =
    KNOWN_UPI_APPS.firstOrNull { it.first == pkg }?.second ?: pkg

/** File-backed offline evidence queue for LocalProof. */
object LocalProofQueue {
    private fun file(context: Context) = File(context.filesDir, "localproof_queue.json")
    private fun unmatchedFile(context: Context) = File(context.filesDir, "localproof_unmatched.json")

    @Synchronized
    fun readAll(context: Context): List<JSONObject> = readArray(file(context))

    /**
     * Queue evidence durably. Returns the item, or null when the write
     * failed — the caller must then NOT mark the notification as seen,
     * so a rescan can recover it instead of the credit being lost.
     */
    @Synchronized
    fun enqueue(context: Context, evidence: JSONObject): JSONObject? {
        val item = JSONObject(evidence.toString())
        if (OwnerCore.cleanNullableString(item.optString("id", "")).isBlank()) {
            item.put("id", UUID.randomUUID().toString())
        }
        val all = readArray(file(context)).toMutableList()
        // Same dedupe_key already queued (rescan): keep one copy.
        val key = OwnerCore.cleanNullableString(item.optString("dedupe_key", ""))
        if (key.isNotBlank() && all.any {
                OwnerCore.cleanNullableString(it.optString("dedupe_key", "")) == key
            }) return item
        all.add(item)
        return if (writeArray(file(context), all)) item else null
    }

    @Synchronized
    fun remove(context: Context, id: String) {
        writeArray(file(context), readArray(file(context)).filter {
            OwnerCore.cleanNullableString(it.optString("id", "")) != id
        })
    }

    @Synchronized
    fun clear(context: Context) = writeArray(file(context), emptyList())

    @Synchronized
    fun readUnmatched(context: Context): List<JSONObject> = readArray(unmatchedFile(context))

    @Synchronized
    fun addUnmatched(context: Context, evidence: JSONObject) {
        val all = readArray(unmatchedFile(context)).toMutableList()
        all.add(JSONObject(evidence.toString()))
        writeArray(unmatchedFile(context), all)
    }

    @Synchronized
    fun removeUnmatched(context: Context, id: String) {
        writeArray(unmatchedFile(context), readArray(unmatchedFile(context)).filter {
            OwnerCore.cleanNullableString(it.optString("id", "")) != id
        })
    }

    private fun readArray(f: File): List<JSONObject> {
        if (!f.exists()) return emptyList()
        return try {
            val arr = JSONArray(f.readText())
            buildList { for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { add(it) } }
        } catch (_: Exception) { emptyList() }
    }

    /**
     * Atomic write (tmp + rename): a process kill mid-write used to
     * truncate the queue file, readArray then returned empty and every
     * queued credit was silently lost.
     */
    private fun writeArray(f: File, items: List<JSONObject>): Boolean {
        return try {
            val tmp = File(f.parentFile, f.name + ".tmp")
            tmp.writeText(JSONArray().apply { items.forEach { put(it) } }.toString())
            if (!tmp.renameTo(f)) {
                // Some filesystems refuse rename-over; fall back to copy.
                f.writeText(tmp.readText())
                tmp.delete()
            }
            true
        } catch (_: Exception) {
            false
        }
    }
}

/** Append-only local diagnostics log (masked values only), capped. */
object DiagnosticsLog {
    private const val MAX_LINES = 300
    private fun file(context: Context) = File(context.filesDir, "paynex_diagnostics.log")

    @Synchronized
    fun log(context: Context, message: String) {
        try {
            val line = "${Instant.now()}  ${message.replace("\n", " ").take(400)}\n"
            val f = file(context)
            f.appendText(line)
            val lines = f.readLines()
            if (lines.size > MAX_LINES) f.writeText(lines.takeLast(MAX_LINES).joinToString("\n") + "\n")
        } catch (_: Exception) { }
    }

    fun read(context: Context): List<String> = try {
        if (file(context).exists()) file(context).readLines().filter { it.isNotBlank() } else emptyList()
    } catch (_: Exception) { emptyList() }

    @Synchronized
    fun clear(context: Context) {
        try { file(context).writeText("") } catch (_: Exception) { }
    }
}
