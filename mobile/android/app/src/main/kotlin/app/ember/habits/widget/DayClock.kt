package app.ember.habits.widget

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.json.JSONObject

/**
 * What decides which day it is for a user: the account's [zone] and the local hour their day ends (0 is midnight). The
 * same rule as Core `TimeZones.LocalDay`, checked by `docs/contracts/fixtures/day-end-v1.json`.
 */
internal data class DayClock(val zone: TimeZone, val dayEndHour: Int) {

    private fun wall(now: Long): Calendar = Calendar.getInstance(zone, Locale.US).apply { timeInMillis = now }

    /**
     * The user's day (`yyyy-MM-dd`) at [now]: the date on their wall clock, or the day before while it shows an hour
     * before [dayEndHour].
     */
    fun day(now: Long): String {
        val wall = wall(now)
        if (wall.get(Calendar.HOUR_OF_DAY) < dayEndHour) {
            wall.set(Calendar.HOUR_OF_DAY, 12)
            wall.add(Calendar.DAY_OF_MONTH, -1)
        }
        val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        format.timeZone = zone
        return format.format(Date(wall.timeInMillis))
    }

    /** When the user's next day after [now] starts: [dayEndHour]:00, at its first occurrence when the clock repeats it. */
    fun nextStart(now: Long): Long {
        val wall = wall(now)
        if (wall.get(Calendar.HOUR_OF_DAY) >= dayEndHour) wall.add(Calendar.DAY_OF_MONTH, 1)
        wall.set(Calendar.HOUR_OF_DAY, dayEndHour)
        wall.set(Calendar.MINUTE, 0)
        wall.set(Calendar.SECOND, 0)
        wall.set(Calendar.MILLISECOND, 0)
        val start = wall.timeInMillis
        return if (start - HOUR_MS > now && day(start - HOUR_MS) == day(start)) start - HOUR_MS else start
    }

    companion object {
        private const val HOUR_MS = 60 * 60 * 1000L

        /** The clock of a stored or fetched [day]; one without `dayEndHour` (an older app or server) ends at midnight. */
        fun of(day: JSONObject) = DayClock(WidgetStore.zone(day.optString("timeZone")), day.optInt("dayEndHour"))
    }
}
