package app.ember.habits

import android.app.Notification
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.Context
import app.ember.habits.widget.DayClock
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The weekly cheer: when it is due (Sunday 9:00 in the account's zone, across daylight saving changes), that turning it
 * off leaves no job, and what it posts: the card's text for the week fetched at send time, nothing for a week the card
 * would not show, an answer for another day or a Sunday that has passed, and at most one per Sunday.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WeeklyCheerTest {

    private val context: Context = RuntimeEnvironment.getApplication()
    private val scheduler get() = context.getSystemService(JobScheduler::class.java)
    private val notifications get() = shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications
    private val berlin = "Europe/Berlin"
    private val server = MockWebServer()

    /** 2026-11-28, a Saturday, at 20:00 in Berlin (UTC+1). */
    private val saturdayEvening = at("2026-11-28 20:00", berlin)

    /** 2026-11-29, the Sunday after, at 9:00 in Berlin. */
    private val sunday = at("2026-11-29 09:00", berlin)

    @Before
    fun setUp() {
        AppLanguage.set(context, "en")
    }

    @After
    fun tearDown() {
        WeeklyCheer.stop(context)
        server.shutdown()
    }

    private fun at(local: String, zone: String): Long {
        val format = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US)
        format.timeZone = TimeZone.getTimeZone(zone)
        return format.parse(local)!!.time
    }

    private fun nextSend(local: String, zone: String, dayEndHour: Int) =
        WeeklyCheer.nextSend(DayClock(TimeZone.getTimeZone(zone), dayEndHour), at(local, zone)).timeInMillis

    private fun next(local: String, zone: String = berlin) = nextSend(local, zone, 0)

    private fun week(show: Boolean = true, done: Int = 0, possible: Int = 7, date: String = "2026-11-29") = JSONObject()
        .put("date", date)
        .put("show", show)
        .put("totalDone", done)
        .put("totalPossible", possible)
        .put("headline", if (done == 0) "It's been a quiet week, and that's okay. 💙" else "You nailed every single check-in this week 🔥")
        .put("footer", if (done == 0) "No pressure. Progress happens at its own pace." else "You're on fire. Keep going.")

    private fun runOnSunday(answer: JSONObject?, now: Long = sunday + 60_000) =
        WeeklyCheer.run(context, now) { _, _ -> answer }

    private fun signedIn(dayEndHour: Int = 0) {
        FakeAndroidKeyStore.install()
        app.ember.habits.widget.WidgetKey.set(context, "k".repeat(43), "https://ember.example")
        WeeklyCheer.set(context, true, berlin, account = true, texts = emptyList(), now = saturdayEvening, dayEndHour = dayEndHour)
    }

    @Test
    fun isDueOnSundayAtNineInTheZone() {
        assertEquals(sunday, next("2026-11-28 20:00"))
        assertEquals(sunday, next("2026-11-29 08:59"))
        assertEquals(at("2026-12-06 09:00", berlin), next("2026-11-29 09:00"))
        assertEquals(at("2026-12-06 09:00", berlin), next("2026-12-02 12:00"))
        assertEquals(at("2026-11-29 09:00", "America/New_York"), next("2026-11-29 03:00", "America/New_York"))
    }

    @Test
    fun staysAtNineLocalAcrossDaylightSavingChanges() {
        assertEquals(at("2026-10-25 08:00", "UTC"), next("2026-10-24 12:00"))
        assertEquals(at("2027-03-28 07:00", "UTC"), next("2027-03-27 12:00"))
    }

    @Test
    fun waitsForSaturdayToEndWhenThatIsLaterThanNine() {
        assertEquals(at("2026-11-29 11:00", berlin), nextSend("2026-11-29 09:00", berlin, 11))
        assertEquals(sunday, nextSend("2026-11-29 03:00", berlin, 4))
    }

    @Test
    fun aSundayThatEndsLateStillGetsItsCheerAfterMidnightButNotOnceItEnded() {
        signedIn(dayEndHour = 10)
        val answer = week().put("timeZone", berlin).put("dayEndHour", 10)

        runOnSunday(answer, now = at("2026-11-30 10:00", berlin))
        assertTrue(notifications.isEmpty())

        runOnSunday(answer, now = at("2026-11-30 09:59", berlin))
        assertEquals(1, notifications.size)
    }

    @Test
    fun aDayEndSetElsewhereMovesTheCheerToThatHour() {
        signedIn()

        runOnSunday(week(date = "2026-11-28").put("timeZone", berlin).put("dayEndHour", 12), now = sunday)
        WeeklyCheer.schedule(context, sunday)

        assertTrue(notifications.isEmpty())
        assertEquals(at("2026-11-29 12:00", berlin) - sunday, scheduler.getPendingJob(WeeklyCheer.JOB_ID)!!.minLatencyMillis)
    }

    @Test
    fun turningItOffLeavesNoJob() {
        signedIn()
        assertNotNull(scheduler.getPendingJob(WeeklyCheer.JOB_ID))

        WeeklyCheer.set(context, false, berlin, account = true, texts = emptyList())

        assertNull(scheduler.getPendingJob(WeeklyCheer.JOB_ID))
        assertEquals(WeeklyCheer.Outcome.DONE, runOnSunday(week()))
        assertTrue(notifications.isEmpty())
    }

    @Test
    fun withAnAccountTheJobWaitsForSundayAndANetwork() {
        signedIn()

        val job = scheduler.getPendingJob(WeeklyCheer.JOB_ID)!!
        assertEquals(sunday - saturdayEvening, job.minLatencyMillis)
        assertTrue(job.isPersisted)
        assertNotNull(job.requiredNetwork)
    }

    @Test
    fun aQuietWeekPostsTheGentleLinesOnce() {
        signedIn()

        assertEquals(WeeklyCheer.Outcome.DONE, runOnSunday(week()))
        assertEquals(WeeklyCheer.Outcome.DONE, runOnSunday(week()))

        val posted = shadowOf(notifications.single())
        assertEquals("Last 7 days", posted.contentTitle)
        assertEquals("It's been a quiet week, and that's okay. 💙\nNo pressure. Progress happens at its own pace.", posted.bigText)
    }

    @Test
    fun aLockedScreenShowsOnlyTheCheersNameNotTheWeek() {
        signedIn()

        runOnSunday(week(done = 3, possible = 7))

        val posted = notifications.single()
        assertEquals(Notification.VISIBILITY_PRIVATE, posted.visibility)
        val locked = shadowOf(posted.publicVersion)
        assertEquals("Weekly cheer", locked.contentTitle)
        assertNull(locked.contentText)
        assertNull(locked.bigText)
    }

    @Test
    fun aPartialWeekPostsTheCardsCountLineInTheAppsLanguage() {
        signedIn()
        AppLanguage.set(context, "de")

        runOnSunday(week(done = 3, possible = 7))

        assertEquals("3 Check-ins in den letzten 7 Tagen. Jeder einzelne zählt.", shadowOf(notifications.single()).bigText)
    }

    @Test
    fun nothingToSummariseOrAnAnswerForAnotherDayPostsNothing() {
        signedIn()

        runOnSunday(week(show = false, possible = 0))
        runOnSunday(week(date = "2026-11-28"))
        runOnSunday(JSONObject())

        assertTrue(notifications.isEmpty())
    }

    @Test
    fun anAccountThatMovedToAZoneWhereSundayNineIsStillAheadGetsItsCheerThere() {
        signedIn()
        val honolulu = "Pacific/Honolulu"

        assertEquals(WeeklyCheer.Outcome.DONE, runOnSunday(week(date = "2026-11-28").put("timeZone", honolulu), now = sunday))
        WeeklyCheer.schedule(context, sunday)

        val there = at("2026-11-29 09:00", honolulu)
        assertEquals(there - sunday, scheduler.getPendingJob(WeeklyCheer.JOB_ID)!!.minLatencyMillis)
        assertTrue(notifications.isEmpty())
        runOnSunday(week().put("timeZone", honolulu), now = there)
        assertEquals(1, notifications.size)
    }

    @Test
    fun anAccountThatMovedToAZoneWhereSundayNineHasPassedGetsItsCheerAtOnce() {
        signedIn()

        runOnSunday(week().put("timeZone", "Asia/Tokyo"))

        assertEquals(1, notifications.size)
    }

    @Test
    fun aFailedFetchIsRetriedUntilTheSundayHasPassed() {
        signedIn()

        assertEquals(WeeklyCheer.Outcome.RETRY, runOnSunday(null))
        assertEquals(WeeklyCheer.Outcome.DONE, runOnSunday(week(), now = at("2026-11-30 00:05", berlin)))

        assertTrue(notifications.isEmpty())
    }

    @Test
    fun withoutAnAccountItPostsTheTextMadeForThatSundayWithoutANetwork() {
        val text = WeeklyCheer.Text("2026-11-29", "Last 7 days", "4 check-ins in the last 7 days. Every one of those counts.")
        val later = WeeklyCheer.Text("2026-12-06", "Last 7 days", "A week still to come")
        WeeklyCheer.set(context, true, berlin, account = false, texts = listOf(text, later), now = saturdayEvening)
        assertNull(scheduler.getPendingJob(WeeklyCheer.JOB_ID)!!.requiredNetwork)

        runOnSunday(null)

        assertEquals(text.body, shadowOf(notifications.single()).bigText)
    }

    @Test
    fun withoutAnAccountATextForAnotherSundayPostsNothing() {
        val text = WeeklyCheer.Text("2026-11-22", "Last 7 days", "A week that has passed")
        WeeklyCheer.set(context, true, berlin, account = false, texts = listOf(text), now = saturdayEvening)

        runOnSunday(null)

        assertTrue(notifications.isEmpty())
    }

    @Test
    fun fetchesTheWeekWithTheWidgetKeyAndRetriesOnlyWhatALaterTryMayFix() {
        val base = server.url("/").toString().removeSuffix("/")
        server.enqueue(MockResponse().setBody(week().toString()))
        server.enqueue(MockResponse().setResponseCode(503))
        server.enqueue(MockResponse().setResponseCode(403))

        assertEquals("2026-11-29", WeeklyCheer.fetch(context, base, "k".repeat(43))!!.getString("date"))
        assertNull(WeeklyCheer.fetch(context, base, "k".repeat(43)))
        assertEquals(0, WeeklyCheer.fetch(context, base, "k".repeat(43))!!.length())

        val request = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("/api/widget/weekly", request.path)
        assertEquals("Widget " + "k".repeat(43), request.getHeader("Authorization"))
    }
}
