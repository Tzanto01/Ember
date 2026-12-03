package app.ember.habits.widget

import android.app.NotificationManager
import android.content.Intent
import androidx.core.app.NotificationCompat
import app.ember.habits.TodayHost
import app.ember.habits.uuid
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager
import com.capacitorjs.plugins.localnotifications.NotificationStorage
import com.getcapacitor.JSObject
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Clearing a day's pending reminders outside the app's JS: which ones a settled habit or routine stops, and which a
 * reminder's "Done" tap stops before JS has checked it in.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class DayRemindersTest {

    private lateinit var host: TodayHost
    private val context get() = host.context

    @Before
    fun setUp() {
        host = TodayHost()
    }

    private val tomorrow get() = LocalDate.parse(host.today).plusDays(1).toString()

    private fun pending(vararg ids: Int) = ids.filter { PluginReminders.pending(context, it) }.toSet()

    @Test
    fun aSettledHabitLosesOnlyItsOwnPendingRemindersForThatDayNotTheTimers() {
        PluginReminders.schedule(context, 11, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 12, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 13, PluginReminders.habitExtra(5, tomorrow))
        PluginReminders.schedule(context, 14, PluginReminders.habitExtra(6, host.today))
        PluginReminders.schedule(context, 15, PluginReminders.habitExtra(5, host.today, userId = "user-2"))
        PluginReminders.schedule(context, 16, PluginReminders.habitExtra(5, host.today).put("timer", true))

        DayReminders.clear(context, "user-1", host.today, setOf(uuid(5)))

        assertEquals(setOf(13, 14, 15, 16), pending(11, 12, 13, 14, 15, 16))
    }

    @Test
    fun aSettledHabitsDeliveredRemindersAndEndedTimerLeaveTheShadeButAnOpenHabitsStay() {
        PluginReminders.schedule(context, 1, PluginReminders.habitExtra(5, host.today).put("timer", true))
        PluginReminders.schedule(context, 18, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 19, PluginReminders.habitExtra(6, host.today))
        val manager = context.getSystemService(NotificationManager::class.java)
        for (id in listOf(1, 18, 19)) {
            manager.notify(id, NotificationCompat.Builder(context, "reminders").setSmallIcon(android.R.drawable.ic_dialog_info).build())
        }

        DayReminders.clear(context, "user-1", host.today, setOf(uuid(5)))

        assertEquals(listOf(19), manager.activeNotifications.map { it.id })
    }

    @Test
    fun aReminderWhoseTimeHasPassedButWhoseInexactAlarmHasNotFiredYetStopsToo() {
        PluginReminders.schedule(context, 17, PluginReminders.habitExtra(5, host.today), at = "2000-01-01T07:00:00.000Z")

        DayReminders.clear(context, "user-1", host.today, setOf(uuid(5)))

        assertEquals(emptySet<Int>(), pending(17))
    }

    @Test
    fun aRoutineReminderStopsOnlyOnceEveryHabitItRemindsOfIsSettled() {
        PluginReminders.schedule(context, 21, PluginReminders.routineExtra(7, host.today, 5, 6))

        DayReminders.clear(context, "user-1", host.today, setOf(uuid(5)))
        assertEquals(setOf(21), pending(21))

        DayReminders.clear(context, "user-1", host.today, setOf(uuid(5), uuid(6)))
        assertEquals(emptySet<Int>(), pending(21))
    }

    @Test
    fun clearingTheSettledRowsOfTodaysSnapshotStopsTheirRemindersAndThoseOfTheCheckedInHabit() {
        host.today(host.habit(5, "Walk", "done", 1, 1), host.habit(6, "Read", "partial", 1, 2), host.habit(8, "Stretch"))
        PluginReminders.schedule(context, 31, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 32, PluginReminders.habitExtra(6, host.today))
        PluginReminders.schedule(context, 33, PluginReminders.habitExtra(8, host.today))

        DayReminders.clearSettled(context, "user-1", host.today, uuid(8))

        assertEquals(setOf(32), pending(31, 32, 33))
    }

    /** A tap on reminder [id]'s [action] as the plugin's PendingIntent sends it, carrying the reminder it was built from. */
    private fun doneTap(id: Int, action: String = DayReminders.DONE_ACTION) =
        forgedTap(id, action, NotificationStorage(context).getSavedNotificationAsJSObject(id.toString())?.toString())

    /** The same tap as another app can send it to the exported activity, carrying [notification] or nothing. */
    private fun forgedTap(id: Int, action: String = DayReminders.DONE_ACTION, notification: String? = null) =
        Intent(Intent.ACTION_MAIN)
            .putExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, id)
            .putExtra(LocalNotificationManager.ACTION_INTENT_KEY, action)
            .apply { if (notification != null) putExtra(LocalNotificationManager.NOTIFICATION_OBJ_INTENT_KEY, notification) }

    @Test
    fun aDoneTapThatCompletesTheDayStopsThatHabitsOtherRemindersThatDay() {
        host.today(host.habit(5, "Walk"), host.habit(6, "Water", "partial", 1, 3))
        PluginReminders.schedule(context, 41, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 42, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 43, PluginReminders.habitExtra(6, host.today))
        PluginReminders.schedule(context, 44, PluginReminders.habitExtra(6, host.today))

        DayReminders.doneTapped(context, doneTap(41))
        DayReminders.doneTapped(context, doneTap(43))

        assertEquals(setOf(43, 44), pending(41, 42, 43, 44))
    }

    @Test
    fun aPlainTapOrAnUnknownNotificationStopsNothing() {
        host.today(host.habit(5, "Walk"))
        PluginReminders.schedule(context, 51, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 52, PluginReminders.habitExtra(5, host.today))

        DayReminders.doneTapped(context, doneTap(51, action = "tap"))
        DayReminders.doneTapped(context, doneTap(99))

        assertEquals(setOf(51, 52), pending(51, 52))
    }

    @Test
    fun aDoneTapForgedWithoutTheRemindersOwnUserHabitAndDayStopsNothing() {
        host.today(host.habit(5, "Walk"))
        PluginReminders.schedule(context, 61, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(context, 62, PluginReminders.habitExtra(5, host.today))
        val guessed = JSObject().put("id", 61).put("extra", PluginReminders.habitExtra(5, host.today, userId = "user-2"))

        DayReminders.doneTapped(context, forgedTap(61))
        DayReminders.doneTapped(context, forgedTap(61, notification = guessed.toString()))
        DayReminders.doneTapped(context, forgedTap(61, notification = "{\"id\":61}"))
        DayReminders.doneTapped(context, forgedTap(61, notification = "not json"))

        assertEquals(setOf(61, 62), pending(61, 62))
    }
}
