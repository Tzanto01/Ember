package app.ember.habits.widget

import java.io.File
import java.time.Instant
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** The user's day on the phone is the one Core and the web app have, by their shared cases. */
class DayClockTest {

    private val fixture = JSONObject(
        generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "docs/contracts/fixtures/day-end-v1.json") }
            .first { it.isFile }
            .readText(),
    )

    private fun JSONArray.each(check: (String, JSONObject, DayClock) -> Unit) {
        for (i in 0 until length()) {
            val case = getJSONObject(i)
            val clock = DayClock(TimeZone.getTimeZone(case.getString("timezone")), case.getInt("dayEndHour"))
            check(case.getString("name"), case, clock)
        }
    }

    @Test
    fun theDayFollowsTheSharedCases() = fixture.getJSONArray("dayCases").each { name, case, clock ->
        assertEquals(name, case.getString("day"), clock.day(Instant.parse(case.getString("utc")).toEpochMilli()))
    }

    @Test
    fun theNextDayStartsAtTheSharedInstants() = fixture.getJSONArray("startCases").each { name, case, clock ->
        val start = Instant.parse(case.getString("startsAt"))

        assertEquals(name, start, Instant.ofEpochMilli(clock.nextStart(start.toEpochMilli() - 1)))
        assertEquals(name, start, Instant.ofEpochMilli(clock.nextStart(start.toEpochMilli() - 20 * 60 * 60 * 1000)))
    }
}
