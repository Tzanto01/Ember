package app.ember.habits.widget

import app.ember.habits.InMemoryContext
import app.ember.habits.uuid
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A day the widget fetched replaces the stored snapshot only for the same user and no earlier date, and never shows
 * less than the check-ins the server has not confirmed yet.
 */
class WidgetStoreFetchTest {

    private val context = InMemoryContext()

    private fun row(id: Long, state: String = "open", count: Int = 0, timesPerDay: Int = 1) =
        JSONObject().put("id", uuid(id)).put("name", "Habit $id").put("state", state).put("count", count).put("timesPerDay", timesPerDay)

    private fun day(date: String, vararg rows: JSONObject) = JSONObject()
        .put("date", date)
        .put("habits", JSONArray(rows.toList()))
        .put("more", 0)
        .put("done", rows.count { it.getString("state") == "done" })
        .put("total", rows.size)

    private fun answer(date: String, vararg rows: JSONObject, userId: String = "user-1", next: JSONObject? = null) =
        day(date, *rows).put("userId", userId).put("timeZone", "Europe/Berlin").put("next", next ?: JSONObject.NULL)

    private lateinit var seen: WidgetStore.Version

    @Before
    fun setUp() {
        WidgetStore.save(context, "user-1", "2027-03-10", "Europe/Berlin", JSONArray().put(row(1)), 0, null, null, null)
        seen = WidgetStore.version(context)!!
    }

    private fun fetch(answer: JSONObject) = WidgetStore.saveFetched(context, answer, seen)

    private fun stored() = WidgetStore.stored(context)!!

    private fun JSONObject.row(id: Long): JSONObject {
        val habits = getJSONArray("habits")
        return (0 until habits.length()).map { habits.getJSONObject(it) }.first { it.getString("id") == uuid(id) }
    }

    @Test
    fun aPendingCheckInRaisesTheFetchedRowAndKeepsTheDaysDoneInStep() {
        WidgetStore.addPending(context, "user-1", uuid(1), "2027-03-11", 1)
        WidgetStore.addPending(context, "user-1", uuid(2), "2027-03-11", 2)
        WidgetStore.addPending(context, "user-1", uuid(3), "2027-03-12", 2)

        val fetched = answer(
            "2027-03-11",
            row(1, timesPerDay = 3),
            row(2, timesPerDay = 2),
            next = day("2027-03-12", row(3, timesPerDay = 3)),
        )
        assertTrue(fetch(fetched))

        val today = stored()
        assertEquals("partial", today.row(1).getString("state"))
        assertEquals(1, today.row(1).getInt("count"))
        assertEquals("done", today.row(2).getString("state"))
        assertEquals(2, today.row(2).getInt("count"))
        assertEquals(1, today.getInt("done"))
        val next = today.getJSONObject("next")
        assertEquals("partial", next.row(3).getString("state"))
        assertEquals(2, next.row(3).getInt("count"))
        assertEquals(0, next.getInt("done"))
    }

    private fun push(today: JSONObject, next: JSONObject? = null) {
        val held = today.optJSONArray("held")
        WidgetStore.save(context, "user-1", today.getString("date"), "Europe/Berlin", today.getJSONArray("habits"), 0, null, null, next, held)
        seen = WidgetStore.version(context)!!
    }

    @Test
    fun aRowTheAppHoldsKeepsItsStoredStateThroughEveryFetchOnTheSameDate() {
        push(
            day("2027-03-10", row(1, "done", 1), row(2, "partial", 1, 3), row(3)).put("held", JSONArray().put(uuid(1)).put(uuid(2))),
            day("2027-03-11", row(1, "done", 1), row(2)).put("held", JSONArray().put(uuid(1))),
        )
        val server = answer("2027-03-10", row(1), row(2), row(3, "done", 1), next = day("2027-03-11", row(1), row(2)))

        for (each in 1..2) {
            assertTrue(fetch(JSONObject(server.toString())))
            seen = WidgetStore.version(context)!!

            val today = stored()
            assertEquals("done", today.row(1).getString("state"))
            assertEquals(1, today.row(1).getInt("count"))
            assertEquals("partial", today.row(2).getString("state"))
            assertEquals(1, today.row(2).getInt("count"))
            assertEquals("done", today.row(3).getString("state"))
            assertEquals(2, today.getInt("done"))
            val next = today.getJSONObject("next")
            assertEquals("done", next.row(1).getString("state"))
            assertEquals("open", next.row(2).getString("state"))
            assertEquals(1, next.getInt("done"))
        }

        assertTrue(fetch(answer("2027-03-11", row(1), row(2))))
        assertEquals("done", stored().row(1).getString("state"))
        assertEquals(1, stored().getInt("done"))
    }

    @Test
    fun withoutHeldRowsOrOnAnotherDateTheFetchedRowsWin() {
        push(day("2027-03-10", row(1, "done", 1)))
        assertTrue(fetch(answer("2027-03-10", row(1))))
        assertEquals("open", stored().row(1).getString("state"))

        push(day("2027-03-10", row(1, "done", 1)).put("held", JSONArray().put(uuid(1))))
        assertTrue(fetch(answer("2027-03-11", row(1))))
        assertEquals("open", stored().row(1).getString("state"))
        assertEquals(0, stored().getInt("done"))
    }

    @Test
    fun anEarlierDayIsStoredOnlyWhenTheDayNowEndsAtAnotherHour() {
        assertFalse(fetch(answer("2027-03-09", row(1))))

        assertTrue(fetch(answer("2027-03-09", row(1)).put("dayEndHour", 10)))

        assertEquals("2027-03-09", stored().getString("date"))
        assertEquals(10, stored().getInt("dayEndHour"))
    }

    @Test
    fun aPendingCheckInNeverLowersARowTheServerAlreadyHasFurther() {
        WidgetStore.addPending(context, "user-1", uuid(1), "2027-03-11", 1)
        WidgetStore.addPending(context, "user-1", uuid(2), "2027-03-11", 1)

        assertTrue(fetch(answer("2027-03-11", row(1, "partial", 2, 3), row(2, "done", 1, 2))))

        assertEquals("partial", stored().row(1).getString("state"))
        assertEquals(2, stored().row(1).getInt("count"))
        assertEquals("done", stored().row(2).getString("state"))
        assertEquals(1, stored().getInt("done"))
    }

    @Test
    fun pendingCheckInsOfAnotherUserOrDayLeaveTheRowAndEveryEntryStaysPending() {
        WidgetStore.addPending(context, "user-2", uuid(1), "2027-03-11", 1)
        WidgetStore.addPending(context, "user-1", uuid(1), "2027-03-09", 1)
        WidgetStore.addPending(context, "user-1", uuid(1), "2027-03-11", 1)

        assertTrue(fetch(answer("2027-03-11", row(1), row(2))))

        assertEquals("done", stored().row(1).getString("state"))
        assertEquals("open", stored().row(2).getString("state"))
        assertEquals(3, WidgetStore.takePending(context).length())
    }

    @Test
    fun aDayForTheSameUserReplacesTheSnapshotWithAFreshTapToken() {
        val token = stored().getString("token")

        assertTrue(fetch(answer("2027-03-10", row(1, "done", 1))))

        assertEquals("done", stored().row(1).getString("state"))
        assertNotEquals(token, stored().getString("token"))
    }

    @Test
    fun aDayForAnotherUserOrAnEarlierDateOrWithoutAStoredSnapshotIsNotStored() {
        val before = stored().toString()

        assertFalse(fetch(answer("2027-03-11", row(2), userId = "user-2")))
        assertFalse(fetch(answer("2027-03-09", row(2))))
        assertEquals(before, stored().toString())

        WidgetStore.clear(context)
        assertFalse(fetch(answer("2027-03-11", row(2))))
        assertFalse(WidgetStore.hasSnapshot(context))
    }

    @Test
    fun anInvalidDayKeepsTheStoredSnapshot() {
        val before = stored().toString()
        val invalid = listOf(
            answer("2027-03-11", row(2, "skipped")),
            answer("2027-03-11", row(2).put("id", 2)),
            answer("11.03.2027", row(2)),
            answer("2027-03-11", row(2)).put("total", 5),
            answer("2027-03-11", row(2), next = day("2027-03-11", row(3))),
            answer("2027-03-11", *(1L..26L).map { row(it) }.toTypedArray()),
            answer("2027-03-11", row(2)).apply { remove("timeZone") },
            answer("2027-03-11", row(2)).apply { remove("habits") },
        )
        for (each in invalid) assertFalse(each.toString(), fetch(each))
        assertEquals(before, stored().toString())
    }
}
