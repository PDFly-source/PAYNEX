package com.paynex.localproof

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class ObservationIdentityTest {
    @Test fun sameNotificationProducesSameId() {
        assertEquals(
            ObservationIdentity.stableId("com.example.upi", "key-1", 123456L),
            ObservationIdentity.stableId("com.example.upi", "key-1", 123456L)
        )
    }

    @Test fun changedNotificationIdentityProducesDifferentId() {
        val original = ObservationIdentity.stableId("com.example.upi", "key-1", 123456L)
        assertNotEquals(original, ObservationIdentity.stableId("com.example.upi", "key-2", 123456L))
        assertNotEquals(original, ObservationIdentity.stableId("com.other.upi", "key-1", 123456L))
        assertNotEquals(original, ObservationIdentity.stableId("com.example.upi", "key-1", 123457L))
    }

    @Test fun generatedIdIsUuidShaped() {
        val id = ObservationIdentity.stableId("com.example.upi", "key-1", 123456L)
        assertEquals(36, id.length)
        assertEquals(4, id.count { it == '-' })
    }
}
