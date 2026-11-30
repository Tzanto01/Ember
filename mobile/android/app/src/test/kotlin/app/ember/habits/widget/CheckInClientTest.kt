package app.ember.habits.widget

import android.app.Notification
import android.app.NotificationManager
import android.os.SystemClock
import app.ember.habits.FakeAndroidKeyStore
import app.ember.habits.TodayHost
import app.ember.habits.uuid
import com.capacitorjs.plugins.localnotifications.LocalNotification
import com.capacitorjs.plugins.localnotifications.NotificationStorage
import com.getcapacitor.JSObject
import java.time.LocalDate
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * One widget check-in request against a local server: what it sends, which answers update the row and settle the
 * pending check-in, and that every failure leaves the check-in pending for JS to replay.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class CheckInClientTest {

    private lateinit var host: TodayHost
    private val server = MockWebServer()
    private val key = "k".repeat(43)
    private val confirmed = """{"state":"done","count":2,"timesPerDay":2}"""

    @Before
    fun setUp() {
        host = TodayHost()
        server.start()
        host.today(host.habit(5, "Walk", "partial", 1, 2))
        WidgetStore.addPending(host.context, "user-1", uuid(5), host.today, 2)
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    private fun answer(status: Int, body: String = "") = server.enqueue(MockResponse().setResponseCode(status).setBody(body))

    private fun send(deadline: Long = SystemClock.elapsedRealtime() + 8000, alsoInFlight: Int = 0) {
        val base = server.url("/").toString().removeSuffix("/")
        WidgetStore.inFlight("user-1", uuid(5), host.today, 1 + alsoInFlight)
        try {
            CheckInClient.send(host.context, base, key, host.token, "user-1", uuid(5), host.today, deadline)
        } finally {
            WidgetStore.inFlight("user-1", uuid(5), host.today, -1 - alsoInFlight)
        }
    }

    private val notifications get() = host.context.getSystemService(NotificationManager::class.java)

    /** Posts reminder [id] as the local-notifications plugin does: the notification, and the plugin's record with its `extra`. */
    private fun deliver(id: Int, habitId: Long, date: String, userId: String = "user-1") {
        val extra = JSObject().put("userId", userId).put("habitId", uuid(habitId)).put("date", date)
        val record = JSObject().put("id", id).put("title", "Ember").put("body", "A gentle nudge")
            .put("schedule", JSObject().put("at", "2026-01-01T07:00:00.000Z")).put("extra", extra)
        NotificationStorage(host.context).appendNotifications(listOf(LocalNotification.buildNotificationFromJSObject(record)))
        notifications.notify(id, Notification.Builder(host.context, "reminders").setSmallIcon(android.R.drawable.ic_dialog_info).build())
    }

    private fun shown() = notifications.activeNotifications.map { it.id }.toSet()

    private fun row() = WidgetStore.current(host.context)!!.getJSONArray("habits").getJSONObject(0)

    private fun pendingCount(): Int? {
        val pending = WidgetStore.takePending(host.context)
        return if (pending.length() == 0) null else pending.getJSONObject(0).getInt("count")
    }

    @Test
    fun postsTheHabitsUuidAndDayWithTheWidgetKey() {
        answer(200, confirmed)

        send()

        val request = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("POST", request.method)
        assertEquals("/api/widget/check-in", request.path)
        assertEquals("Widget $key", request.getHeader("Authorization"))
        assertEquals("application/json", request.getHeader("Content-Type"))
        assertEquals("application/json", request.getHeader("Accept"))
        val body = JSONObject(request.body.readUtf8())
        assertEquals(setOf("habitId", "date"), body.keys().asSequence().toSet())
        assertEquals(uuid(5), body.get("habitId"))
        assertEquals(host.today, body.getString("date"))
    }

    @Test
    fun aConfirmedCheckInUpdatesTheRowAndLeavesNothingPending() {
        answer(200, confirmed)

        send()

        assertEquals("done", row().getString("state"))
        assertEquals(2, row().getInt("count"))
        assertNull(pendingCount())
    }

    @Test
    fun aDoneAnswerRemovesThatHabitsDeliveredReminderForThatDayAndItsPluginRecord() {
        deliver(11, 5, host.today)
        deliver(12, 5, LocalDate.parse(host.today).minusDays(1).toString())
        deliver(13, 6, host.today)
        deliver(14, 5, host.today, userId = "user-2")
        answer(200, confirmed)

        send()

        assertEquals(setOf(12, 13, 14), shown())
        val records = NotificationStorage(host.context)
        assertNull(records.getSavedNotificationAsJSObject("11"))
        assertNotNull(records.getSavedNotificationAsJSObject("12"))
    }

    @Test
    fun aDoneAnswerCancelsThatHabitsPendingRemindersForThatDaySoNoNudgeFollowsTheCheckIn() {
        PluginReminders.schedule(host.context, 21, PluginReminders.habitExtra(5, host.today))
        PluginReminders.schedule(host.context, 22, PluginReminders.habitExtra(6, host.today))
        answer(200, confirmed)

        send()

        assertFalse(PluginReminders.pending(host.context, 21))
        assertTrue(PluginReminders.pending(host.context, 22))
    }

    @Test
    fun aPartialAnswerKeepsThePendingReminders() {
        PluginReminders.schedule(host.context, 21, PluginReminders.habitExtra(5, host.today))
        answer(200, """{"state":"partial","count":2,"timesPerDay":3}""")

        send()

        assertTrue(PluginReminders.pending(host.context, 21))
    }

    @Test
    fun aPartialAnswerLeavesTheDeliveredReminder() {
        deliver(11, 5, host.today)
        answer(200, """{"state":"partial","count":2,"timesPerDay":3}""")

        send()

        assertEquals(setOf(11), shown())
    }

    @Test
    fun anAnswerBelowTheTappedCountUpdatesTheRowButKeepsTheCheckInPending() {
        answer(200, """{"state":"partial","count":1,"timesPerDay":3}""")

        send()

        assertEquals(3, row().getInt("timesPerDay"))
        assertEquals(2, pendingCount())
    }

    @Test
    fun anAnswerWhileAnotherTapOnTheRowIsInFlightLeavesTheRowToThatTap() {
        answer(200, confirmed)

        send(alsoInFlight = 1)

        assertEquals("partial", row().getString("state"))
        assertEquals(1, row().getInt("count"))
        assertNull(pendingCount())
    }

    @Test
    fun failedOrInvalidAnswersLeaveTheRowAndTheCheckInPending() {
        val answers = listOf(
            MockResponse().setResponseCode(500).setBody(confirmed),
            MockResponse().setResponseCode(401),
            MockResponse().setResponseCode(302).setHeader("Location", server.url("/elsewhere")),
            MockResponse().setBody("not json"),
            MockResponse().setBody("""{"state":"skipped","count":2,"timesPerDay":2}"""),
            MockResponse().setBody("""{"state":"done","count":-1,"timesPerDay":2}"""),
            MockResponse().setBody("""{"state":"done","count":2,"timesPerDay":0}"""),
            MockResponse().setBody("""{"state":"done","count":2}"""),
            MockResponse().setBody("""{"state":"done","count":2,"timesPerDay":2,"pad":"${"x".repeat(5000)}"}"""),
        )
        for (each in answers) {
            server.enqueue(each)
            send()
            assertEquals(each.toString(), "partial", row().getString("state"))
            assertEquals(1, row().getInt("count"))
            assertEquals(2, pendingCount())
            WidgetStore.addPending(host.context, "user-1", uuid(5), host.today, 2)
        }
        assertEquals(answers.size, server.requestCount)
    }

    @Test
    fun aRejectedKeyIsErasedAndAnyOtherFailureKeepsIt() {
        FakeAndroidKeyStore.install()
        WidgetKey.set(host.context, key, "https://ember.example")

        answer(500)
        send()
        assertNotNull(WidgetKey.get(host.context))

        answer(401)
        send()
        assertNull(WidgetKey.get(host.context))
        assertEquals("https://ember.example", WidgetKey.apiBase(host.context))
    }

    @Test
    fun aServerSlowerThanTheTapsBudgetIsCutOffAndTheCheckInStaysPending() {
        server.enqueue(MockResponse().setBody(confirmed).setHeadersDelay(2000, TimeUnit.MILLISECONDS))

        val started = System.nanoTime()
        send(deadline = SystemClock.elapsedRealtime() + 1200)
        val tookMs = (System.nanoTime() - started) / 1_000_000

        assertEquals(1, server.requestCount)
        assertTrue("took $tookMs ms", tookMs < 2500)
        assertEquals(1, row().getInt("count"))
        assertEquals(2, pendingCount())
    }

    @Test
    fun withLessThanASecondLeftNoRequestIsSent() {
        answer(200, confirmed)

        send(deadline = SystemClock.elapsedRealtime() + 999)

        assertEquals(0, server.requestCount)
        assertEquals(2, pendingCount())
    }
}
