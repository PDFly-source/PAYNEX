package com.paynex.owner

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UpiAppsTest {

    private fun app(pkg: String, label: String, canHandle: Boolean = true) =
        DiscoveredUpiApp(pkg, label, icon = null, canHandleIntent = canHandle, component = null)

    @Test
    fun `known apps sort by priority then unknown apps by label`() {
        val sorted = UpiApps.sortApps(
            listOf(
                app("in.jfs.jiofinance", "JioFinance"),
                app("com.example.zeta", "Zeta Pay"),
                app("com.fampay.in", "FamApp"),
                app("net.one97.paytm", "Paytm"),
                app("com.example.alpha", "Alpha Pay"),
                app("com.google.android.apps.nbu.paisa.user", "Google Pay"),
                app("indwin.c3.shareapp", "slice")
            )
        )
        assertEquals(
            listOf(
                "com.google.android.apps.nbu.paisa.user",
                "net.one97.paytm",
                "com.fampay.in",
                "indwin.c3.shareapp",
                "in.jfs.jiofinance",
                "com.example.alpha",
                "com.example.zeta"
            ),
            sorted.map { it.packageName }
        )
    }

    @Test
    fun `device apps from 2027-01-02 are all in the known list`() {
        // FamApp, Paytm, slice, GPay, JioFinance showed in the system
        // chooser while the in-app chooser listed none.
        val known = UpiApps.KNOWN_UPI_APPS.map { it.first }.toSet()
        assertTrue(
            known.containsAll(
                listOf(
                    "com.fampay.in",
                    "net.one97.paytm",
                    "indwin.c3.shareapp",
                    "com.google.android.apps.nbu.paisa.user",
                    "in.jfs.jiofinance"
                )
            )
        )
        assertEquals(known.size, UpiApps.KNOWN_UPI_APPS.size) // no duplicates
    }
}
