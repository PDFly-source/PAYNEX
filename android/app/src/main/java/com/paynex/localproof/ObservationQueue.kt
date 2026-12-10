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

    fun enqueue(context: Context, deviceId: String, event: JSONObject): Boolean = synchronized(lock) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val queue = read(prefs.getString(KEY, "[]"))
        val id = event.optString("event_uuid")
        if (queue.any { it.optJSONObject("event")?.optString("event_uuid") == id }) return true
        if (queue.length() >= MAX_ITEMS) return false
        queue.put(JSONObject().put("device_id", deviceId).put("event", JSONObject(event.toString())))
        val persisted = prefs.edit().putString(KEY, queue.toString()).commit()
        if (persisted) ObservationDrainWorker.enqueue(context)
        persisted
    }

    /** Oldest-first; remove only after successful server acknowledgement. */
    fun drain(context: Context, send: (String, JSONObject) -> Unit): Exception? = synchronized(lock) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        var queue = read(prefs.getString(KEY, "[]"))
        while (queue.length() > 0) {
            val item = queue.optJSONObject(0)
            if (item == null) {
                queue = withoutFirst(queue)
                if (!prefs.edit().putString(KEY, queue.toString()).commit()) {
                    return IllegalStateException("Could not persist observation queue")
                }
                continue
            }
            try {
                send(item.getString("device_id"), item.getJSONObject("event"))
                queue = withoutFirst(queue)
                if (!prefs.edit().putString(KEY, queue.toString()).commit()) {
                    return IllegalStateException("Could not persist observation queue")
                }
            } catch (error: Exception) {
                return error
            }
        }
        null
    }

    fun pendingCount(context: Context): Int = synchronized(lock) {
        read(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "[]")).length()
    }

    /** Explicit consent withdrawal/revocation discards locally queued observations. */
    fun clear(context: Context) = synchronized(lock) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).commit()
    }

    private fun withoutFirst(source: JSONArray): JSONArray {
        val result = JSONArray()
        for (index in 1 until source.length()) result.put(source.get(index))
        return result
    }

    private fun read(raw: String?): JSONArray = try { JSONArray(raw ?: "[]") } catch (_: Exception) { JSONArray() }
}
