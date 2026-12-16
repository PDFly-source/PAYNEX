package com.paynex.owner

import org.junit.Assert.*
import org.junit.Test

class PremiumModuleCatalogTest {
    @Test fun containsExactlySixtyUniqueRoutes() {
        assertEquals(60, PremiumModuleCatalog.modules.size)
        assertEquals(60, PremiumModuleCatalog.modules.map { it.id }.distinct().size)
    }

    @Test fun localProofRouteIsInsideTheSingleOwnerNavigationCatalog() {
        val module = PremiumModuleCatalog.find("localproof")
        assertNotNull(module)
        assertEquals("Trust & Verification", module!!.category)
        assertEquals("/api/admin/premium/devices", module.sourceArgument)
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
            // Added 2026-12-14 with worker tests in worker/test/premium-modules.test.js:
            // each of these is an admin-authenticated, read-only, bounded resource.
            "/api/admin/premium/links", "/api/admin/premium/collection", "/api/admin/premium/checkout",
            "/api/admin/premium/keys", "/api/admin/premium/recovery", "/api/admin/premium/exports",
            "/api/admin/premium/tax", "/api/admin/premium/backup"
        )
        PremiumModuleCatalog.modules.map { it.sourceArgument }
            .filter { it.startsWith("/api/") }
            .forEach { assertTrue("Unverified API route: $it", allowed.contains(it)) }
    }

    @Test fun sensitiveMerchantFeaturesUseOnlyVerifiedReadOnlyOwnerEndpoints() {
        // These modules were previously unmapped. They may only point at the specific
        // owner-scoped read endpoints that exist and are covered by worker tests. They
        // must never point at merchant-key routes (/api/v1/...) or a public web path.
        val expected = mapOf(
            "upi-collection" to "/api/admin/premium/collection",
            "payment-links" to "/api/admin/premium/links",
            "qr-upi-intent" to "/api/admin/premium/collection",
            "payment-verification" to "/api/admin/verification-attempts",
            "data-export" to "/api/admin/premium/exports",
            "payment-recovery" to "/api/admin/premium/recovery"
        )
        expected.forEach { (id, route) ->
            val module = PremiumModuleCatalog.find(id)
            assertNotNull("missing module $id", module)
            assertEquals("unexpected mapping for $id", route, module!!.sourceArgument)
        }
        PremiumModuleCatalog.modules.forEach {
            assertFalse("merchant-key route leaked into owner catalog: ${it.id}",
                it.sourceArgument.startsWith("/api/v1/"))
        }
    }

    @Test fun everyRouteMapsToAnOwnerEndpointOrIsOperatorManaged() {
        // 60/60 assessed. Backup is operator-managed but still reports real status through
        // a read-only owner endpoint, so no route is left without a data source.
        val unmapped = PremiumModuleCatalog.modules.filter { !it.sourceArgument.startsWith("/api/admin/") }
        assertEquals(emptyList<String>(), unmapped.map { it.id })
        assertEquals("/api/admin/premium/backup", PremiumModuleCatalog.find("backup-restore")!!.sourceArgument)
    }

    @Test fun nativePremiumFormsRejectInvalidMerchantIdsAndAmounts() {
        assertFalse(NativePremiumFormValidation.isValid("products-services", "not-a-uuid", "Plan", "subscription", "100", "30"))
        assertFalse(NativePremiumFormValidation.isValid("products-services", "123e4567-e89b-12d3-a456-426614174000", "Plan", "subscription", "0", "30"))
        assertFalse(NativePremiumFormValidation.isValid("products-services", "123e4567-e89b-12d3-a456-426614174000", "Plan", "subscription", "100", "0"))
    }

    @Test fun nativePremiumFormsValidateDiscountCustomerAndTicketFields() {
        val merchant = "123e4567-e89b-12d3-a456-426614174000"
        assertFalse(NativePremiumFormValidation.isValid("discounts", merchant, "SAVE", "percent", "101", ""))
        assertTrue(NativePremiumFormValidation.isValid("discounts", merchant, "SAVE10", "percent", "10", ""))
        assertFalse(NativePremiumFormValidation.isValid("customers", merchant, "cust-01", "Customer", "not-an-email", ""))
        assertTrue(NativePremiumFormValidation.isValid("support-inbox", merchant, "Help needed", "Please help", "urgent", ""))
        assertFalse(NativePremiumFormValidation.isValid("support-inbox", merchant, "Hi", "", "unknown", ""))
    }

    @Test fun integrationAndLoyaltyFormsValidateWithoutMoneySemantics() {
        val merchant = "123e4567-e89b-12d3-a456-426614174000"
        assertTrue(NativePremiumFormValidation.isValid("merchant-integrations", merchant, "CRM", "crm", "https://example.com/hook", ""))
        assertFalse(NativePremiumFormValidation.isValid("merchant-integrations", merchant, "CRM", "crm", "http://example.com", ""))
        assertTrue(NativePremiumFormValidation.isValid("loyalty-rewards", merchant, "cust-01", "-10", "Manual correction", ""))
        assertFalse(NativePremiumFormValidation.isValid("loyalty-rewards", merchant, "cust-01", "0", "No change", ""))
    }

    @Test fun allEightRecentlyAddedModulesArePresent() {
        val expected = setOf("settlement-payouts", "upi-mandates", "payment-recovery", "fraud-queue",
            "kyc-vault", "multi-store", "loyalty-rewards", "tax-insights")
        assertTrue(PremiumModuleCatalog.modules.map { it.id }.containsAll(expected))
    }
    
    @Test fun analyticsNeverTurnsMissingOrInvalidFieldsIntoZero() {
        val counts = org.json.JSONObject().put("merchants_active", 7)
            .put("transactions_total", 0).put("risk_flags_open", -1)
            .put("refunds_pending", "unknown")
        assertEquals(7L, analyticsCount(counts, "merchants_active"))
        assertEquals(0L, analyticsCount(counts, "transactions_total"))
        assertNull(analyticsCount(counts, "merchants_pending"))
        assertNull(analyticsCount(counts, "risk_flags_open"))
        assertNull(analyticsCount(counts, "refunds_pending"))
        assertNull(analyticsCount(org.json.JSONObject().put("fractional", 1.5), "fractional"))
        assertNull(analyticsCount(org.json.JSONObject().put("decimalString", "12"), "decimalString"))
        assertNull(analyticsCount(null, "merchants_active"))
    }

    @Test fun premiumRecordFilterSearchesAcrossCommonFieldsAndIsCaseInsensitive() {
        val rows = org.json.JSONArray()
            .put(org.json.JSONObject().put("id", "abc-123").put("display_name", "Alice Example").put("status", "active"))
            .put(org.json.JSONObject().put("id", "def-456").put("title", "Gold Subscription").put("status", "disabled"))
            .put(org.json.JSONObject().put("id", "ghi-789").put("code", "SAVE20"))
        assertEquals(3, filterPremiumRecords(rows, "").size)
        assertEquals("abc-123", filterPremiumRecords(rows, "ALICE").single().optString("id"))
        assertEquals("def-456", filterPremiumRecords(rows, "subscription").single().optString("id"))
        assertEquals("ghi-789", filterPremiumRecords(rows, "save20").single().optString("id"))
        assertTrue(filterPremiumRecords(rows, "missing").isEmpty())
    }

    @Test fun nativeRecordFilterIncludesMerchantAndSupportFields() {
        val rows = org.json.JSONArray()
            .put(org.json.JSONObject().put("merchant_id", "merchant-123").put("requester_ref", "buyer@example.test")
                .put("channel", "email").put("priority", "urgent").put("message_count", 3))
            .put(org.json.JSONObject().put("merchant_id", "merchant-456").put("phone", "+910000000000")
                .put("amount_minor", 5900).put("created_at", "2026-12-13"))
        assertEquals(1, filterPremiumRecords(rows, "buyer@example.test").size)
        assertEquals(1, filterPremiumRecords(rows, "urgent").size)
        assertEquals(1, filterPremiumRecords(rows, "merchant-456").size)
        assertEquals(1, filterPremiumRecords(rows, "5900").size)
        assertEquals(1, filterPremiumRecords(rows, "2026-12-13").size)
    }

    @Test fun discountFormValidatesOptionalRedemptionLimit() {
        val merchant = "123e4567-e89b-12d3-a456-426614174000"
        assertTrue(NativePremiumFormValidation.isValid("discounts", merchant, "SAVE10", "percent", "10", "500", "0"))
        assertTrue(NativePremiumFormValidation.isValid("discounts", merchant, "SAVE10", "percent", "10", "", "25"))
        assertFalse(NativePremiumFormValidation.isValid("discounts", merchant, "SAVE10", "percent", "10", "", "-1"))
        assertFalse(NativePremiumFormValidation.isValid("discounts", merchant, "SAVE10", "percent", "10", "", "2.5"))
    }


    @Test fun reconciliationQueueFiltersStatusesAndRejectsUnknownStates() {
        val route = PremiumModuleCatalog.find("reconciliation")!!.sourceArgument
        assertEquals("$route?status=open", premiumReviewQueueRoute("reconciliation", route, "open"))
        assertEquals("$route?status=resolved", premiumReviewQueueRoute("bank-reconciliation", route, "resolved"))
        assertEquals("$route?status=open", premiumReviewQueueRoute("reconciliation", route, "all"))
        assertEquals(route, premiumReviewQueueRoute("fraud-queue", route, "open"))
    }

    @Test fun reviewActionsOnlyBuildAllowlistedPathsForUUIDRecords() {
        val id = "123e4567-e89b-12d3-a456-426614174000"
        assertEquals("/api/admin/reconciliation/$id/investigate", premiumReviewActionPath("reconciliation", id, "investigate"))
        assertEquals("/api/admin/reconciliation/$id/resolve", premiumReviewActionPath("bank-reconciliation", id, "resolve"))
        assertEquals("/api/admin/reconciliation/$id/ignore", premiumReviewActionPath("reconciliation", id, "ignore"))
        assertEquals("/api/admin/risk-flags/$id/review", premiumReviewActionPath("fraud-queue", id, "review"))
        assertEquals("/api/admin/risk-flags/$id/dismiss", premiumReviewActionPath("risk-fraud-rules", id, "dismiss"))
        assertNull(premiumReviewActionPath("reconciliation", id, "confirm-paid"))
        assertNull(premiumReviewActionPath("unknown", id, "resolve"))
        assertNull(premiumReviewActionPath("reconciliation", "not-a-uuid", "resolve"))
    }


    @Test fun nativeReviewQueueFilterSearchesTransactionAndReasonFields() {
        val rows = org.json.JSONArray()
            .put(org.json.JSONObject().put("id", "case-1").put("transaction_id", "txn-abc")
                .put("business_name", "OxigenDev").put("reason_code", "pending_confirmation_timeout"))
            .put(org.json.JSONObject().put("id", "flag-2").put("flag_code", "payment_confirmation_delayed")
                .put("severity", "medium").put("status", "open"))
        assertEquals(2, filterNativeReviewRecords(rows, "").size)
        assertEquals("case-1", filterNativeReviewRecords(rows, "OXIGENDEV").single().optString("id"))
        assertEquals("case-1", filterNativeReviewRecords(rows, "txn-abc").single().optString("id"))
        assertEquals("flag-2", filterNativeReviewRecords(rows, "DELAYED").single().optString("id"))
        assertTrue(filterNativeReviewRecords(rows, "not-found").isEmpty())
    }

    @Test fun merchantModulesUseOnlyExistingMerchantKeyApiRoutes() {
        val expected = mapOf(
            "merchant-workspace" to "/api/v1/summary",
            "merchant-profile" to "/api/v1/merchant/upi",
            "upi-collection" to "/api/v1/payment-attempts",
            "transactions" to "/api/v1/transactions?limit=50&offset=0",
            "orders" to "/api/v1/orders",
            "payment-links" to "/api/v1/payment-links",
            "refund-workflows" to "/api/v1/refunds",
            "webhook-management" to "/api/v1/webhooks",
            "webhook-delivery" to "/api/v1/webhook-deliveries?limit=50&offset=0",
            "api-management" to "/api/v1/api-keys",
            "reports" to "/api/v1/analytics"
        )
        expected.forEach { (module, route) ->
            assertEquals(route, NativeMerchantModuleRoutes.path(module))
        }
        assertNull(NativeMerchantModuleRoutes.path("admin-control"))
        assertNull(NativeMerchantModuleRoutes.path("merchant-management"))
        assertNull(NativeMerchantModuleRoutes.path("reconciliation"))
        assertTrue(NativeMerchantModuleRoutes.path("orders")!!.startsWith("/api/v1/"))
    }

    @Test fun merchantOfferAndOperationalModulesMapToExistingRoutes() {
        assertEquals("/api/v1/offers", NativeMerchantModuleRoutes.path("products-services"))
        assertEquals("/api/v1/subscriptions", NativeMerchantModuleRoutes.path("billing-subscriptions"))
        assertEquals("/api/v1/payment-attempts", NativeMerchantModuleRoutes.path("payment-verification"))
        assertEquals("/api/v1/ledger/journals", NativeMerchantModuleRoutes.path("tax-insights"))
        assertNull(NativeMerchantModuleRoutes.path("admin-control"))
        assertNull(NativeMerchantModuleRoutes.path("backup-restore"))
    }

    @Test fun merchantOnlySessionCannotBrowseOwnerAdminModules() {
        val merchantModules = nativeModulesForSession(false)
        assertTrue(merchantModules.isNotEmpty())
        assertTrue(merchantModules.all { NativeMerchantModuleRoutes.path(it.id) != null })
        assertFalse(merchantModules.any { it.category == "Owner" })
        assertFalse(merchantModules.any { it.id in setOf("admin-control", "merchant-management", "backup-restore", "risk-fraud-rules") })
    }

    @Test fun ownerSessionRetainsAllSixtyNativeModules() {
        assertEquals(60, nativeModulesForSession(true).size)
        assertEquals(60, nativeModulesForSession(true).map { it.id }.distinct().size)
    }

    @Test fun sessionRouteResolverNeverFallsBackToOwnerRoutesForMerchantOnlySessions() {
        val merchantIds = nativeModulesForSession(false).map { it.id }
        assertTrue(merchantIds.isNotEmpty())
        merchantIds.forEach { id ->
            val route = nativeApiRouteForSession(id, false)
            assertNotNull("missing merchant route for $id", route)
            assertTrue("merchant route must be merchant API for $id: $route", route!!.startsWith("/api/v1/"))
        }
        assertNull(nativeApiRouteForSession("admin-control", false))
        assertNull(nativeApiRouteForSession("backup-restore", false))
    }

    @Test fun ownerRouteResolverRetainsOwnerAdminScopeAndReviewFilters() {
        assertEquals("/api/admin/overview", nativeApiRouteForSession("overview", true))
        assertEquals("/api/admin/reconciliation?status=resolved", nativeApiRouteForSession("reconciliation", true, "resolved"))
        assertEquals("/api/v1/orders", nativeApiRouteForSession("orders", false))
    }

}


    @Test fun merchantResourceIdsCannotInjectAdditionalUrlPathSegments() {
        assertEquals("123e4567-e89b-12d3-a456-426614174000",
            merchantResourcePathSegment(" 123e4567-e89b-12d3-a456-426614174000 "))
        assertEquals("key_01-abc", merchantResourcePathSegment("key_01-abc"))
        listOf("", "../admin", "a/b", "a?x=1", "a#fragment", "white space", "a\\\\b")
            .forEach { assertNull("unsafe path segment accepted: $it", merchantResourcePathSegment(it)) }
        assertNull(merchantResourcePathSegment("x".repeat(129)))
    }
