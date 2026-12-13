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

    @Test fun allEightRecentlyAddedModulesArePresent() {
        val expected = setOf("settlement-payouts", "upi-mandates", "payment-recovery", "fraud-queue",
            "kyc-vault", "multi-store", "loyalty-rewards", "tax-insights")
        assertTrue(PremiumModuleCatalog.modules.map { it.id }.containsAll(expected))
    }
}
