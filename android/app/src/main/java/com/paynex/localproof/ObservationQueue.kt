package com.paynex.localproof

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Device-local FIFO. Stores only minimised event payloads and device IDs, never API keys. */
object ObservationQueue {
    private const val PREFS = "localproof"
    private const val KEY = "pending_observations"
    private const val MAX_ITEMS = 100
    private val lock = Any()

    fun enqueue(context: Context, deviceId: String, event: JSONObject): Boolean {
        val persisted = synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val queue = read(SecretStore.decrypt(prefs.getString(KEY, "")))
            val id = event.optString("event_uuid")
            var duplicate = false
            for (index in 0 until queue.length()) {
                if (queue.optJSONObject(index)?.optJSONObject("event")?.optString("event_uuid") == id) {
                    duplicate = true
                    break
                }
            }
            if (duplicate) return@synchronized true
            if (queue.length() >= MAX_ITEMS) return@synchronized false
            queue.put(JSONObject().put("device_id", deviceId).put("event", JSONObject(event.toString())))
            prefs.edit().putString(KEY, SecretStore.encrypt(queue.toString())).commit()
        }
        if (persisted) ObservationDrainWorker.enqueue(context)
        return persisted
    }

    /**
     * Oldest-first. Network I/O is deliberately outside the queue lock so consent
     * withdrawal and new observations are never blocked by a slow connection.
     * The head item is removed only after a successful server acknowledgement.
     */
    fun drain(
        context: Context,
        canSend: () -> Boolean = { true },
        send: (String, JSONObject) -> Unit
    ): Exception? {
        while (canSend()) {
            val item = synchronized(lock) {
                val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val queue = read(SecretStore.decrypt(prefs.getString(KEY, "")))
                queue.optJSONObject(0)?.let {
                    JSONObject().put("device_id", it.optString("device_id"))
                        .put("event", JSONObject(it.optJSONObject("event")?.toString() ?: "{}"))
                }
            } ?: return null

            val deviceId = item.optString("device_id")
            val event = item.optJSONObject("event") ?: return IllegalStateException("Invalid queued observation")
            try {
                if (!canSend()) return null
                send(deviceId, event)
            } catch (error: Exception) {
                return error
            }

            val saved = synchronized(lock) {
                val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val queue = read(SecretStore.decrypt(prefs.getString(KEY, "")))
                val head = queue.optJSONObject(0)
                val sameHead = head != null &&
                    head.optString("device_id") == deviceId &&
                    head.optJSONObject("event")?.optString("event_uuid") == event.optString("event_uuid")
                if (!sameHead) return@synchronized true // queue was cleared or changed while sending
                val next = withoutFirst(queue)
                prefs.edit().putString(KEY, SecretStore.encrypt(next.toString())).commit()
            }
            if (!saved) return IllegalStateException("Could not persist observation queue")
        }
        return null
    }

    fun pendingCount(context: Context): Int = synchronized(lock) {
        read(SecretStore.decrypt(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, ""))).length()
    }

    /** Explicit consent withdrawal/revocation discards locally queued observations. */
    fun clear(context: Context): Boolean = synchronized(lock) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).commit()
    }

    private fun withoutFirst(source: JSONArray): JSONArray {
        val result = JSONArray()
        for (index in 1 until source.length()) result.put(source.get(index))
        return result
    }

    private fun read(raw: String?): JSONArray = try {
        JSONArray(raw?.takeIf { it.isNotBlank() } ?: "[]")
    } catch (_: Exception) {
        JSONArray()
    }
}
