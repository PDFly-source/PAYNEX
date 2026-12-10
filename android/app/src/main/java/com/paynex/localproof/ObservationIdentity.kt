package com.paynex.localproof

import java.security.MessageDigest
import java.util.UUID

/** Stable identifier for repeated callbacks of the same posted notification. */
object ObservationIdentity {
    fun stableId(packageName: String, notificationKey: String, postTime: Long): String {
        val identity = "$packageName|$notificationKey|$postTime"
        val digest = MessageDigest.getInstance("SHA-256").digest(identity.toByteArray(Charsets.UTF_8))
        return UUID.nameUUIDFromBytes(digest).toString()
    }
}
