package com.paynex.owner

import org.junit.Assert.*
import org.junit.Test

class PremiumModuleCatalogTest {
    @Test fun containsExactlySixtyUniqueRoutes() {
        assertEquals(60, PremiumModuleCatalog.modules.size)
        assertEquals(60, PremiumModuleCatalog.modules.map { it.id }.distinct().size)
    }

    @Test fun everyModuleHasNativeNavigationMetadata() {
        PremiumModuleCatalog.modules.forEach {
            assertTrue(it.id.matches(Regex("[a-z0-9-]+")))
            assertTrue(it.title.isNotBlank())
            assertTrue(it.category.isNotBlank())
            assertTrue(it.description.isNotBlank())
            assertTrue(it.contentKind.isNotBlank())
        }
    }


    @Test fun apiMappingsUseOnlyImplementedOwnerRouteFamilies() {
        val allowed = setOf(
            "/api/admin/overview", "/api/admin/health", "/api/admin/audit",
            "/api/admin/merchants", "/api/admin/refunds", "/api/admin/reconciliation",
            "/api/admin/risk-flags", "/api/admin/sessions", "/api/admin/verification-attempts",
            "/api/admin/kyc-documents", "/api/admin/mode-onboarding",
            "/api/admin/billing/invoices", "/api/admin/billing/journal/verify",
            "/api/admin/commercial-settings", "/api/admin/premium/customers",
            "/api/admin/premium/products", "/api/admin/premium/discounts",
            "/api/admin/premium/support/tickets", "/api/admin/premium/disputes",
            "/api/admin/premium/webhooks", "/api/admin/premium/devices",
            "/api/admin/premium/branding", "/api/admin/premium/integrations",
            "/api/admin/premium/mandates", "/api/admin/premium/loyalty", "/api/admin/premium/settlements",
            "/api/admin/premium/settlements"
        )
        PremiumModuleCatalog.modules.map { it.sourceArgument }
            .filter { it.startsWith("/api/") }
            .forEach { assertTrue("Unverified API route: $it", allowed.contains(it)) }
    }

    @Test fun sensitiveMerchantFeaturesDoNotInventOwnerEndpoints() {
        val unsupported = setOf("upi-collection", "payment-links", "qr-upi-intent",
            "payment-verification", "data-export", "payment-recovery")
        PremiumModuleCatalog.modules.filter { unsupported.contains(it.id) }
            .forEach { assertFalse(it.sourceArgument.startsWith("/api/")) }
    }

    @Test fun allEightRecentlyAddedModulesArePresent() {
        val expected = setOf("settlement-payouts", "upi-mandates", "payment-recovery", "fraud-queue",
            "kyc-vault", "multi-store", "loyalty-rewards", "tax-insights")
        assertTrue(PremiumModuleCatalog.modules.map { it.id }.containsAll(expected))
    }
}
