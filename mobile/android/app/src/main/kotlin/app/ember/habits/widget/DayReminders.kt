package app.ember.habits.widget

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager
import com.capacitorjs.plugins.localnotifications.NotificationStorage
import com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher
import org.json.JSONException
import org.json.JSONObject

/**
 * The reminders the app scheduled through the local-notifications plugin, delivered or still waiting for their alarm.
 * Both carry only the plugin's id; the reminder's `extra` (`userId`, `date` and a `habitId`, or a `routineId` with the
 * `habitIds` it reminds of, as the app's `reminders.ts` writes it) lives in the plugin's own record of that id
 * ([NotificationStorage]).
 */
internal object DayReminders {

    /** The `actionId` of a habit reminder's "Done" button, as the app's `reminders.ts` registers it. */
    const val DONE_ACTION = "done"

    /** The `extra` fields that tie a "Done" tap to the reminder it came from. */
    private val ISSUED_KEYS = listOf("userId", "habitId", "date")

    /**
     * Clears the reminders of [userId] on [date] for [habitId] and for every habit today's snapshot
     * ([WidgetStore.current]) of that user and day shows as done or resting ([clear]).
     */
    fun clearSettled(context: Context, userId: String, date: String, habitId: String? = null) {
        val settled = rows(context, userId, date)
            .filter { it.optString("state") == "done" || it.optString("state") == "rest" }
            .mapNotNull { RecordId.of(it.opt("id")) }
            .toSet()
        clear(context, userId, date, if (habitId != null) settled + habitId else settled)
    }

    /**
     * A reminder's "Done" tap, as the local-notifications plugin hands it to the app, before the app's JS checks it in:
     * when it names a habit reminder the plugin still holds, carries that reminder's own `userId`, `habitId` and `date`
     * (only the plugin's PendingIntent has them, so a tap forged through the exported activity is ignored, as the JS
     * side's `takeIssued` does) and today's snapshot row shows this tap completes that day, clears that day's reminders
     * for the habit ([clear]), so they stop even when the app is closed before its check-in ends. A rebuild from the
     * live habit list schedules them again when the check-in never landed.
     */
    fun doneTapped(context: Context, intent: Intent) {
        try {
            if (intent.getStringExtra(LocalNotificationManager.ACTION_INTENT_KEY) != DONE_ACTION) return
            val id = intent.getIntExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, Int.MIN_VALUE)
            if (id == Int.MIN_VALUE) return
            val extra = NotificationStorage(context).getSavedNotificationAsJSObject(id.toString())?.optJSONObject("extra") ?: return
            if (!extra.has("habitId") || extra.optBoolean("timer") || extra.optBoolean("letGo")) return
            val carried = JSONObject(intent.getStringExtra(LocalNotificationManager.NOTIFICATION_OBJ_INTENT_KEY) ?: return)
                .optJSONObject("extra") ?: return
            if (ISSUED_KEYS.any { carried.opt(it)?.toString() != extra.opt(it)?.toString() }) return
            val userId = extra.optString("userId")
            val date = extra.optString("date")
            val habitId = RecordId.of(extra.opt("habitId")) ?: return
            val row = rows(context, userId, date).firstOrNull { RecordId.of(it.opt("id")) == habitId } ?: return
            if (row.optString("state") != "done" && row.optInt("count") + 1 < row.optInt("timesPerDay", 1)) return
            clear(context, userId, date, setOf(habitId))
        } catch (e: JSONException) {
        } catch (e: RuntimeException) {
        }
    }

    /** The rows of today's snapshot ([WidgetStore.current]) when it is [userId]'s for [date], else none. */
    private fun rows(context: Context, userId: String, date: String): List<JSONObject> {
        val snapshot = WidgetStore.current(context) ?: return emptyList()
        if (snapshot.optString("userId") != userId || snapshot.optString("date") != date) return emptyList()
        val rows = snapshot.optJSONArray("habits") ?: return emptyList()
        return (0 until rows.length()).mapNotNull { rows.optJSONObject(it) }
    }

    /**
     * Clears the reminders of [userId] on [date] with nothing left to remind of: a habit's when it is in [settled], a
     * routine's when every habit it reminds of is. A delivered one leaves the shade and its record is forgotten the way the
     * plugin does when the user dismisses one. A pending one, also one whose time has passed but whose inexact alarm hasn't
     * fired yet, loses its alarm and its record the way the plugin's `cancel` does, except the habit timer's. A failure leaves the rest in place.
     */
    fun clear(context: Context, userId: String, date: String, settled: Set<String>) {
        if (settled.isEmpty()) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val storage = NotificationStorage(context)
        try {
            val shown = manager.activeNotifications.associateBy { it.id }
            for (id in storage.getSavedNotificationIds()) {
                val number = id.toIntOrNull() ?: continue
                val extra = storage.getSavedNotificationAsJSObject(id)?.optJSONObject("extra") ?: continue
                if (extra.optString("userId") != userId || extra.optString("date") != date) continue
                if (!remindsOnlyOf(extra, settled)) continue
                val record = storage.getSavedNotification(id)
                val delivered = shown[number]
                if (delivered != null) {
                    manager.cancel(delivered.tag, delivered.id)
                    if (LocalNotificationManager.isSafeToForget(record)) storage.deleteNotification(id)
                } else if (record != null && !extra.optBoolean("timer")) {
                    cancelAlarm(context, number)
                    storage.deleteNotification(id)
                }
            }
        } catch (e: RuntimeException) {
        }
    }

    private fun remindsOnlyOf(extra: JSONObject, settled: Set<String>): Boolean {
        if (extra.has("habitId")) return RecordId.of(extra.opt("habitId")) in settled
        val habitIds = extra.optJSONArray("habitIds")
        if (!extra.has("routineId") || habitIds == null || habitIds.length() == 0) return false
        return (0 until habitIds.length()).all { RecordId.of(habitIds.opt(it)) in settled }
    }

    /** Cancels the plugin's alarm for notification [id], as its `cancel` does. */
    private fun cancelAlarm(context: Context, id: Int) {
        var flags = PendingIntent.FLAG_NO_CREATE
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags = flags or PendingIntent.FLAG_MUTABLE
        val alarm = PendingIntent.getBroadcast(context, id, Intent(context, TimedNotificationPublisher::class.java), flags) ?: return
        context.getSystemService(AlarmManager::class.java)?.cancel(alarm)
        alarm.cancel()
    }
}
