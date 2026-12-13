package com.paynex.owner

import com.paynex.owner.ui.ModuleArchetype
import com.paynex.owner.ui.NativeScreen
import com.paynex.owner.ui.WorkspaceCatalog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Guards the port: every one of the 60 web routes must exist as a native screen. */
class WorkspaceCatalogTest {

    @Test
    fun `catalog carries exactly sixty routes`() {
        assertEquals(60, WorkspaceCatalog.routes.size)
        assertEquals(60, WorkspaceCatalog.ROUTE_COUNT)
    }

    @Test
    fun `route ids are unique`() {
        val ids = WorkspaceCatalog.routes.map { it.id }
        assertEquals(ids.size, ids.toSet().size)
    }

    @Test
    fun `every route from the web workspace is present`() {
        val expected = listOf(
            "overview", "owner-dashboard", "admin-control", "merchant-management", "merchant-workspace",
            "merchant-overview", "merchant-profile", "merchant-payment-methods", "products-services", "customers",
            "discounts", "checkout-studio", "team-access", "bank-reconciliation", "issues-support",
            "receipts-tax", "merchant-integrations", "merchant-onboarding", "support-inbox", "storefront-branding",
            "upi-collection", "payment-links", "invoices", "collection-config", "qr-upi-intent",
            "transactions", "orders", "refund-workflows", "api-management", "developer-workspace",
            "webhook-management", "webhook-delivery", "api-logs", "localproof", "reconciliation",
            "payment-verification", "disputes-evidence", "device-fleet", "security-audit", "session-management",
            "device-security", "activity-history", "risk-fraud-rules", "reports", "data-export",
            "settings", "notifications", "system-health", "backup-restore", "release-controls",
            "billing-subscriptions", "pricing-plan-builder", "settlement-payouts", "upi-mandates", "payment-recovery",
            "fraud-queue", "kyc-vault", "multi-store", "loyalty-rewards", "tax-insights",
        )
        assertEquals(60, expected.size)
        expected.forEach { id -> assertNotNull("missing route $id", WorkspaceCatalog.byId[id]) }
    }

    @Test
    fun `every route resolves to a screen implementation`() {
        WorkspaceCatalog.routes.forEach { route ->
            val implemented = if (route.archetype == ModuleArchetype.NATIVE) {
                route.nativeScreen != null
            } else {
                route.endpoint != null || route.backendNote.isNotBlank()
            }
            assertTrue("route ${route.id} has no screen", implemented)
        }
    }

    @Test
    fun `the seven web only pages have native screens`() {
        val native = WorkspaceCatalog.routes.filter { it.archetype == ModuleArchetype.NATIVE }
        assertEquals(7, native.size)
        assertEquals(
            NativeScreen.entries.toSet(),
            native.mapNotNull { it.nativeScreen }.toSet(),
        )
    }

    @Test
    fun `backend gaps are explicit and small`() {
        val missing = WorkspaceCatalog.backendMissing.map { it.id }.sorted()
        assertEquals(
            listOf("backup-restore", "data-export", "notifications", "payment-recovery", "release-controls"),
            missing,
        )
    }

    @Test
    fun `every category is represented`() {
        val categories = WorkspaceCatalog.categories
        assertEquals(10, categories.size)
        assertTrue(categories.containsAll(listOf("Owner", "Merchant", "Collect", "Payments", "Developer")))
    }

    @Test
    fun `search matches title category and id`() {
        assertEquals(60, WorkspaceCatalog.search("").size)
        assertTrue(WorkspaceCatalog.search("webhook").any { it.id == "webhook-delivery" })
        assertTrue(WorkspaceCatalog.search("Security").all { it.category == "Security" })
        assertTrue(WorkspaceCatalog.search("kyc-vault").any { it.id == "kyc-vault" })
    }

    @Test
    fun `start route exists in the catalog`() {
        assertNotNull(WorkspaceCatalog.byId[WorkspaceCatalog.startRoute])
    }
}
