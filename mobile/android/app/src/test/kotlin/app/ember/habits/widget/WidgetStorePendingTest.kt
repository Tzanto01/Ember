package app.ember.habits.widget

import android.content.Context
import app.ember.habits.InMemoryContext
import app.ember.habits.uuid
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Widget check-ins the server has not confirmed are kept once per user, habit and day until JS takes them. */
class WidgetStorePendingTest {

    private val context = InMemoryContext()
    private val walk = uuid(5)
    private val read = uuid(6)

    private fun taken(): Set<String> {
        val entries = WidgetStore.takePending(context)
        return (0 until entries.length()).map { entries.getJSONObject(it).describe() }.toSet()
    }

    private fun JSONObject.describe() = "${getString("userId")}/${getString("habitId")}/${getString("date")}=${getInt("count")}"

    @Test
    fun takePendingHandsOverEachCheckInOnce() {
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 1)
        WidgetStore.addPending(context, "user-1", read, "2026-03-14", 2)

        assertEquals(setOf("user-1/$walk/2026-03-14=1", "user-1/$read/2026-03-14=2"), taken())
        assertEquals(emptySet<String>(), taken())
    }

    @Test
    fun repeatedTapsOnOneHabitAndDayKeepTheHighestCount() {
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 1)
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 3)
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 2)

        assertEquals(setOf("user-1/$walk/2026-03-14=3"), taken())
    }

    @Test
    fun checkInsForAnotherUserHabitOrDayStaySeparate() {
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 1)
        WidgetStore.addPending(context, "user-2", walk, "2026-03-14", 2)
        WidgetStore.addPending(context, "user-1", read, "2026-03-14", 3)
        WidgetStore.addPending(context, "user-1", walk, "2026-03-15", 4)

        assertEquals(
            setOf("user-1/$walk/2026-03-14=1", "user-2/$walk/2026-03-14=2", "user-1/$read/2026-03-14=3", "user-1/$walk/2026-03-15=4"),
            taken()
        )
    }

    @Test
    fun settlingDropsOnlyTheMatchingEntryOnceTheServerReachedItsCount() {
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 3)
        WidgetStore.addPending(context, "user-1", read, "2026-03-14", 1)

        WidgetStore.settlePending(context, "user-1", walk, "2026-03-14", 2)
        WidgetStore.settlePending(context, "user-2", walk, "2026-03-14", 9)
        WidgetStore.settlePending(context, "user-1", walk, "2026-03-15", 9)
        WidgetStore.settlePending(context, "user-1", read, "2026-03-14", 1)

        assertEquals(setOf("user-1/$walk/2026-03-14=3"), taken())
    }

    @Test
    fun signingOutForgetsPendingCheckIns() {
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 1)

        WidgetStore.clear(context)

        assertEquals(emptySet<String>(), taken())
    }

    @Test
    fun aCheckInStillBeingSentStaysStoredUntilItsRequestEnds() {
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 1)
        WidgetStore.addPending(context, "user-1", read, "2026-03-14", 1)
        WidgetStore.inFlight("user-1", walk, "2026-03-14", 1)

        try {
            assertEquals(setOf(WidgetStore.pendingKey("user-1", read, "2026-03-14")), WidgetStore.unsaved(context))
            assertEquals(setOf("user-1/$read/2026-03-14=1"), taken())
        } finally {
            WidgetStore.inFlight("user-1", walk, "2026-03-14", -1)
        }
        assertEquals(setOf("user-1/$walk/2026-03-14=1"), taken())
    }

    @Test
    fun checkInsAnEarlierVersionStoredWithIntIdsAreHandedOverAsDigitsForJsToConvert() {
        val stored = """[
            {"userId":"user-1","habitId":5,"date":"2026-03-14","count":2},
            {"userId":"user-1","habitId":"$read","date":"2026-03-14","count":1},
            {"userId":"user-1","habitId":0,"date":"2026-03-14","count":1},
            {"userId":"user-1","habitId":"water","date":"2026-03-14","count":1}
        ]"""
        context.getSharedPreferences("ember_widget", Context.MODE_PRIVATE).edit().putString("pending", stored).commit()

        assertEquals(setOf("user-1/5/2026-03-14=2", "user-1/$read/2026-03-14=1"), taken())
    }

    @Test
    fun anUnreadablePendingStoreHandsOverNothingAndTheNextTapStartsAfresh() {
        context.getSharedPreferences("ember_widget", Context.MODE_PRIVATE).edit().putString("pending", "{").commit()

        assertEquals(emptySet<String>(), taken())
        WidgetStore.addPending(context, "user-1", walk, "2026-03-14", 1)
        assertEquals(setOf("user-1/$walk/2026-03-14=1"), taken())
    }
}
