package com.paynex.owner

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build

/**
 * One UPI app the chooser can offer.
 *
 * [canHandleIntent] is true when an intent query actually resolved
 * this package for a upi://pay probe. It is false for a known UPI
 * package that is installed but that every intent query missed
 * (launch-only): tapping it still tries the payment intent first and
 * falls back to the system chooser instantly if that fails — it never
 * silently opens the app's home screen without the payment, because a
 * launch intent would drop the exact amount/UPI ID.
 */
data class DiscoveredUpiApp(
    val packageName: String,
    val label: String,
    val icon: Bitmap?,
    val canHandleIntent: Boolean,
    val component: ComponentName?,
    /** Wallet-account app (FamApp/FamX etc): sorted last, may decline. */
    val isWallet: Boolean = UpiApps.isWalletPackage(packageName, label)
)

/**
 * UPI app discovery that cannot repeat the 2027-01-02 device failure
 * (in-app chooser: "No UPI app was found"; system chooser on the same
 * phone: FamApp, Paytm, slice, GPay, JioFinance).
 *
 * Why the old single query could return empty while the system
 * chooser worked: the system chooser resolves without package-
 * visibility filtering, but queryIntentActivities on Android 11+ only
 * returns packages made visible by the manifest <queries> block, and
 * only when the probe intent matches the handler's intent-filter.
 * The old manifest declared one bare VIEW+upi-scheme query and the
 * probe carried no categories, so handlers declaring
 * VIEW+DEFAULT+BROWSABLE with a upi://pay host (or an OEM visibility
 * quirk) could be filtered out entirely.
 *
 * Fix, in layers (any one layer finding the apps is enough):
 *  1. Manifest <queries>: host form, scheme-only form, and explicit
 *     <package> entries for known UPI apps.
 *  2. Several probe intents (the selected payment intent, bare
 *     upi://pay, both with and without DEFAULT+BROWSABLE) queried
 *     with MATCH_ALL, merged and deduped by package.
 *  3. Known-package fallback: each known UPI package is checked for
 *     existence directly (getPackageInfo / getLaunchIntentForPackage,
 *     visible via the <package> queries entries) and included even
 *     if every intent query missed it.
 */
object UpiApps {

    /**
     * Known UPI apps in chooser priority order: package to fallback
     * label (the installed app's real label wins when available).
     * Keep in sync with the <package> entries in AndroidManifest.xml.
     */
    // Bank-account UPI apps first (GPay/PhonePe/Paytm/slice),
    // wallet-account apps LAST. Ordering only: since 1 Apr 2024 NPCI
    // disallows P2P intent payments to personal VPAs, so any of
    // these may block an app-to-app request — QR scan is primary. Device evidence 2027-01-02:
    // FamX declines paying a personal UPI ID from its wallet account
    // ("security: sending money from FamX account not permitted") —
    // that is FamX's own rule and PAYNEX cannot override it, so the
    // chooser must not put it ahead of bank UPI apps that will work.
    val KNOWN_UPI_APPS: List<Pair<String, String>> = listOf(
        "com.google.android.apps.nbu.paisa.user" to "Google Pay",
        "com.phonepe.app" to "PhonePe",
        "net.one97.paytm" to "Paytm",
        "indwin.c3.shareapp" to "slice",
        "in.org.npci.upiapp" to "BHIM",
        "com.sbi.lotusintouch" to "YONO SBI",
        "in.jfs.jiofinance" to "JioFinance",
        "com.whatsapp" to "WhatsApp",
        "com.dreamplug.androidapp" to "CRED",
        "com.nextbillion.groww" to "Groww",
        // Wallet-account apps: may decline personal-UPI-ID payments.
        "com.fampay.in" to "FamApp",
        "in.amazon.mShop.android.shopping" to "Amazon Pay",
        "com.mobikwik_new" to "MobiKwik",
        "com.freecharge.android" to "Freecharge",
        "com.myairtelapp" to "Airtel Thanks"
    )

    /** Packages whose payment source is a wallet, not a bank account. */
    val WALLET_PACKAGES: Set<String> = setOf(
        "com.fampay.in", // FamApp / FamX
        "in.amazon.mShop.android.shopping", // Amazon Pay wallet
        "com.mobikwik_new",
        "com.freecharge.android",
        "com.myairtelapp" // Airtel Payments Bank wallet flow
    )

    fun isWalletPackage(packageName: String, label: String = ""): Boolean =
        packageName in WALLET_PACKAGES ||
            label.contains("famx", ignoreCase = true) ||
            label.contains("wallet", ignoreCase = true)

    /** Bank UPI apps shown first with a badge (ordering only). */
    val RECOMMENDED_PACKAGES: Set<String> = setOf(
        "com.google.android.apps.nbu.paisa.user",
        "com.phonepe.app",
        "net.one97.paytm",
        "indwin.c3.shareapp"
    )

    fun isRecommended(packageName: String): Boolean =
        packageName in RECOMMENDED_PACKAGES

    private val priority: Map<String, Int> =
        KNOWN_UPI_APPS.mapIndexed { index, (pkg, _) -> pkg to index }.toMap()

    /**
     * Sort: bank UPI apps first (known priority, then label), wallet
     * apps always last even when unknown to the known list.
     * Pure/testable.
     */
    fun sortApps(apps: List<DiscoveredUpiApp>): List<DiscoveredUpiApp> =
        sortApps(apps, emptyList())

    /**
     * Smart routing: learned test-matrix order first (apps that accepted
     * the personal intent first, blocked apps last), then bank-before-
     * wallet known priority for untested apps. Pure/testable.
     */
    fun sortApps(
        apps: List<DiscoveredUpiApp>, learnedOrder: List<String>
    ): List<DiscoveredUpiApp> {
        val learned = learnedOrder.mapIndexed { i, pkg -> pkg to i }.toMap()
        return apps.sortedWith(
            compareBy<DiscoveredUpiApp> { learned[it.packageName] ?: Int.MAX_VALUE }
                .thenBy { if (it.isWallet) 1 else 0 }
                .thenBy { priority[it.packageName] ?: Int.MAX_VALUE }
                .thenBy { it.label.lowercase() }
        )
    }

    fun discover(
        context: Context, intentUri: String,
        learnedOrder: List<String> = emptyList()
    ): List<DiscoveredUpiApp> {
        val pm = context.packageManager
        val ownPackage = context.packageName
        val byPackage = LinkedHashMap<String, DiscoveredUpiApp>()

        // Layer 2: intent queries with several probe shapes.
        for (probe in probeIntents(intentUri)) {
            for (info in queryAll(pm, probe)) {
                val activity = info.activityInfo ?: continue
                val pkg = activity.packageName ?: continue
                if (pkg == ownPackage || byPackage.containsKey(pkg)) continue
                byPackage[pkg] = DiscoveredUpiApp(
                    packageName = pkg,
                    label = info.loadLabel(pm)?.toString()?.takeIf { it.isNotBlank() }
                        ?: knownLabel(pkg) ?: pkg,
                    icon = runCatching { info.loadIcon(pm)?.toBitmap() }.getOrNull(),
                    canHandleIntent = true,
                    component = ComponentName(pkg, activity.name)
                )
            }
        }

        // Layer 3: known-package existence fallback. This is what
        // guarantees FamApp/Paytm/slice/GPay/JioFinance are listed on
        // a phone where they are installed, even if intent queries
        // return nothing.
        for ((pkg, fallbackLabel) in KNOWN_UPI_APPS) {
            if (pkg == ownPackage || byPackage.containsKey(pkg)) continue
            val appInfo = installedAppInfo(pm, pkg) ?: continue
            byPackage[pkg] = DiscoveredUpiApp(
                packageName = pkg,
                label = runCatching { appInfo.loadLabel(pm)?.toString() }.getOrNull()
                    ?.takeIf { it.isNotBlank() } ?: fallbackLabel,
                icon = runCatching { appInfo.loadIcon(pm)?.toBitmap() }.getOrNull(),
                canHandleIntent = false,
                component = null
            )
        }

        return sortApps(byPackage.values.toList(), learnedOrder)
    }

    private fun knownLabel(pkg: String): String? =
        KNOWN_UPI_APPS.firstOrNull { it.first == pkg }?.second

    private fun probeIntents(intentUri: String): List<Intent> {
        fun view(uri: String, browsable: Boolean) = Intent(Intent.ACTION_VIEW, Uri.parse(uri)).apply {
            if (browsable) {
                addCategory(Intent.CATEGORY_DEFAULT)
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
        }
        return listOf(
            view(intentUri, browsable = true),
            view(intentUri, browsable = false),
            view("upi://pay", browsable = true),
            view("upi://pay", browsable = false)
        )
    }

    private fun queryAll(pm: PackageManager, probe: Intent): List<ResolveInfo> =
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.queryIntentActivities(
                    probe,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong())
                )
            } else {
                @Suppress("DEPRECATION")
                pm.queryIntentActivities(probe, PackageManager.MATCH_ALL)
            }
        }.getOrElse { emptyList() }

    private fun installedAppInfo(
        pm: PackageManager,
        pkg: String
    ): android.content.pm.ApplicationInfo? {
        val fromPackageInfo = runCatching {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(pkg, 0)
            }
            info.applicationInfo
        }.getOrNull()
        if (fromPackageInfo != null) return fromPackageInfo
        // Second existence signal: a launch intent. Only used to prove
        // the package is installed — never launched for payment.
        val hasLaunchIntent = runCatching { pm.getLaunchIntentForPackage(pkg) != null }
            .getOrDefault(false)
        if (!hasLaunchIntent) return null
        return runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getApplicationInfo(pkg, 0)
            }
        }.getOrNull()
    }

    private fun Drawable.toBitmap(sizePx: Int = 96): Bitmap? = runCatching {
        if (this is BitmapDrawable && bitmap != null) return@runCatching bitmap
        val width = intrinsicWidth.takeIf { it > 0 } ?: sizePx
        val height = intrinsicHeight.takeIf { it > 0 } ?: sizePx
        val scale = sizePx.toFloat() / maxOf(width, height)
        val outWidth = (width * scale).toInt().coerceAtLeast(1)
        val outHeight = (height * scale).toInt().coerceAtLeast(1)
        val bitmap = Bitmap.createBitmap(outWidth, outHeight, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val oldBounds = copyBounds()
        setBounds(0, 0, canvas.width, canvas.height)
        draw(canvas)
        bounds = oldBounds
        bitmap
    }.getOrNull()
}
