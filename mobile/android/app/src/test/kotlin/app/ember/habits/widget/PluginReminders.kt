package app.ember.habits.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import app.ember.habits.uuid
import com.capacitorjs.plugins.localnotifications.LocalNotification
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager
import com.capacitorjs.plugins.localnotifications.NotificationStorage
import com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher
import com.getcapacitor.JSObject
import org.json.JSONArray

/** Reminders scheduled the way the local-notifications plugin schedules them: its record with the `extra`, and an alarm. */
internal object PluginReminders {

    fun habitExtra(habitId: Long, date: String, userId: String = "user-1"): JSObject =
        JSObject().put("userId", userId).put("habitId", uuid(habitId)).put("date", date)

    fun routineExtra(routineId: Long, date: String, vararg habitIds: Long): JSObject =
        JSObject().put("userId", "user-1").put("routineId", uuid(routineId)).put("date", date)
            .put("habitIds", JSONArray(habitIds.map { uuid(it) }))

    fun schedule(context: Context, id: Int, extra: JSObject, at: String = "2099-01-01T07:00:00.000Z") {
        val record = JSObject().put("id", id).put("title", "Ember").put("body", "A gentle nudge")
            .put("schedule", JSObject().put("at", at)).put("extra", extra)
        NotificationStorage(context).appendNotifications(listOf(LocalNotification.buildNotificationFromJSObject(record)))
        val intent = Intent(context, TimedNotificationPublisher::class.java).putExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, id)
        val alarm = PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_MUTABLE)
        context.getSystemService(AlarmManager::class.java).set(AlarmManager.RTC_WAKEUP, 4_070_934_000_000L, alarm)
    }

    /** True while reminder [id] has both its alarm and its plugin record. */
    fun pending(context: Context, id: Int): Boolean {
        val intent = Intent(context, TimedNotificationPublisher::class.java)
        val alarm = PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_MUTABLE)
        return alarm != null && NotificationStorage(context).getSavedNotificationAsJSObject(id.toString()) != null
    }
}
