package app.ember.habits

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import app.ember.habits.widget.CheckInClient
import app.ember.habits.widget.DayClock
import app.ember.habits.widget.WidgetIntents
import app.ember.habits.widget.WidgetKey
import app.ember.habits.widget.WidgetStore
import java.io.IOException
import java.net.HttpURLConnection
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * The opt-in weekly cheer: one notification on Sunday at [SEND_HOUR]:00 in the account's zone, or once the user's Saturday
 * has ended when that is later ([DayClock]), with the text of Today's "Last 7 days" card. The app hands the setting over ([set]); a persisted job ([WeeklyCheerJob]) waits for the send
 * time. With an account the job fetches the week with the widget key (`/api/widget/weekly`) once a network is up, so
 * the numbers are those at send time, and posts only an answer for that Sunday the card would show. Without an account
 * it posts the text the app made for that Sunday, if any: the app remakes it whenever it leaves the foreground, the
 * last moment device data can change. Nothing is posted for a Sunday that has passed, and at most
 * one cheer per Sunday. Tapping opens Today.
 */
internal object WeeklyCheer {

    /** The local hour of the Discord weekly summary (`WeeklySummaryJob.LocalSendHour`). */
    const val SEND_HOUR = 9

    internal const val JOB_ID = 2
    internal const val CHANNEL = "weekly_cheer"
    internal const val TAG = "weekly_cheer"
    private const val NOTIFICATION_ID = 1
    private const val MAX_ANSWER = 4096
    private const val MAX_TITLE = 200
    private const val MAX_BODY = 1000
    private const val RETRY_MS = 15 * 60 * 1000L

    private const val PREFS = "ember_weekly_cheer"
    private const val ON = "on"
    private const val ZONE = "zone"
    private const val DAY_END_HOUR = "dayEndHour"
    private const val ACCOUNT = "account"
    private const val TARGET = "target"
    private const val SENT = "sent"
    private const val TEXTS = "texts"

    /** Most texts the app hands over at once: this Sunday's (on a Sunday) and the next one's. */
    private const val MAX_TEXTS = 2

    /** The cheer the app made for the Sunday [date] (no-account mode). */
    data class Text(val date: String, val title: String, val body: String)

    /** What a run of the job leaves to do. */
    enum class Outcome { DONE, RETRY }

    private fun prefs(context: Context): SharedPreferences = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun clock(zone: String, prefs: SharedPreferences) = DayClock(WidgetStore.zone(zone), prefs.getInt(DAY_END_HOUR, 0))

    /**
     * Stores the setting with the [texts] made without an account (replacing earlier ones) and schedules the next
     * cheer, or with [on] false (or no [zone]) cancels it and forgets the texts. A job still waiting for the same zone,
     * [dayEndHour] and mode is kept, so a Sunday's cheer due but not yet run survives the app opening. Throws
     * IllegalArgumentException on an invalid hour or text or more than [MAX_TEXTS].
     */
    fun set(
        context: Context,
        on: Boolean,
        zone: String?,
        account: Boolean,
        texts: List<Text>,
        now: Long = System.currentTimeMillis(),
        dayEndHour: Int = 0,
    ) {
        if (dayEndHour !in 0..23) throw IllegalArgumentException("dayEndHour")
        if (texts.size > MAX_TEXTS) throw IllegalArgumentException("texts")
        texts.forEach(::validate)
        if (!on || zone.isNullOrEmpty()) {
            stop(context)
            return
        }
        val stored = JSONArray()
        for (text in texts) stored.put(JSONObject().put("date", text.date).put("title", text.title).put("body", text.body))
        val prefs = prefs(context)
        val same = prefs.getBoolean(ON, false) && prefs.getString(ZONE, null) == zone &&
            prefs.getInt(DAY_END_HOUR, 0) == dayEndHour && prefs.getBoolean(ACCOUNT, false) == account
        prefs.edit()
            .putBoolean(ON, true)
            .putString(ZONE, zone)
            .putInt(DAY_END_HOUR, dayEndHour)
            .putBoolean(ACCOUNT, account)
            .putString(TEXTS, stored.toString())
            .commit()
        val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
        if (same && scheduler.getPendingJob(JOB_ID) != null) return
        schedule(context, now)
    }

    /** Cancels the waiting cheer and forgets the setting and texts (turned off, sign-out). */
    fun stop(context: Context) {
        context.getSystemService(JobScheduler::class.java)?.cancel(JOB_ID)
        prefs(context).edit().remove(ON).remove(ZONE).remove(DAY_END_HOUR).remove(ACCOUNT).remove(TARGET).remove(TEXTS).commit()
    }

    /** The stored text for [date], or null. */
    private fun textFor(prefs: SharedPreferences, date: String): Text? {
        val texts = try {
            JSONArray(prefs.getString(TEXTS, "[]"))
        } catch (e: JSONException) {
            return null
        }
        for (i in 0 until texts.length()) {
            val text = texts.optJSONObject(i) ?: continue
            if (text.optString("date") == date) return Text(date, text.optString("title"), text.optString("body"))
        }
        return null
    }

    /** Schedules the job for the next send time after [now] on the stored clock, needing a network with an account. */
    fun schedule(context: Context, now: Long = System.currentTimeMillis()) {
        val prefs = prefs(context)
        val zone = prefs.getString(ZONE, null)
        val scheduler = context.getSystemService(JobScheduler::class.java) ?: return
        if (!prefs.getBoolean(ON, false) || zone == null) return
        val send = nextSend(clock(zone, prefs), now)
        prefs.edit().putString(TARGET, isoDate(send)).commit()
        val job = JobInfo.Builder(JOB_ID, ComponentName(context, WeeklyCheerJob::class.java))
            .setMinimumLatency(send.timeInMillis - now)
            .setBackoffCriteria(RETRY_MS, JobInfo.BACKOFF_POLICY_LINEAR)
            .setPersisted(true)
        if (prefs.getBoolean(ACCOUNT, false)) job.setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        scheduler.schedule(job.build())
    }

    /** The first Sunday send time on [clock] after [now]: [SEND_HOUR]:00, or the hour the day ends when that is later. */
    fun nextSend(clock: DayClock, now: Long): Calendar {
        val hour = maxOf(SEND_HOUR, clock.dayEndHour)
        val send = Calendar.getInstance(clock.zone)
        send.timeInMillis = now
        send.set(Calendar.HOUR_OF_DAY, hour)
        send.set(Calendar.MINUTE, 0)
        send.set(Calendar.SECOND, 0)
        send.set(Calendar.MILLISECOND, 0)
        while (send.get(Calendar.DAY_OF_WEEK) != Calendar.SUNDAY || send.timeInMillis <= now) {
            send.add(Calendar.DAY_OF_MONTH, 1)
            send.set(Calendar.HOUR_OF_DAY, hour)
        }
        return send
    }

    /**
     * The job's work: posts the cheer for the scheduled Sunday while it is still that Sunday for the user and
     * none was posted for it. [Outcome.RETRY] when [week] (the fetch, given the API origin and key) failed in a way a
     * later try may not (no answer, a 5xx, a 429). With an account the answer's `timeZone` and `dayEndHour` replace
     * stored ones the account has since left; while their send time on this Sunday is still ahead, the cheer waits for it.
     */
    fun run(
        context: Context,
        now: Long = System.currentTimeMillis(),
        week: (String, String) -> JSONObject? = { apiBase, key -> fetch(context, apiBase, key) },
    ): Outcome {
        val prefs = prefs(context)
        val zone = prefs.getString(ZONE, null)
        val target = prefs.getString(TARGET, null)
        if (!prefs.getBoolean(ON, false) || zone == null || target == null) return Outcome.DONE
        val stored = clock(zone, prefs)
        if (stored.day(now) != target || prefs.getString(SENT, null) == target) return Outcome.DONE
        if (prefs.getBoolean(ACCOUNT, false)) {
            val key = WidgetKey.get(context) ?: return Outcome.DONE
            val apiBase = WidgetKey.apiBase(context) ?: return Outcome.DONE
            val answer = week(apiBase, key) ?: return Outcome.RETRY
            val current = if (answer.isNull("timeZone")) "" else answer.optString("timeZone")
            val dayEndHour = answer.optInt("dayEndHour")
            if (current.isNotEmpty() && (current != zone || dayEndHour != stored.dayEndHour)) {
                prefs.edit().putString(ZONE, current).putInt(DAY_END_HOUR, dayEndHour).commit()
                if (isoDate(nextSend(DayClock.of(answer), now)) == target) return Outcome.DONE
            }
            if (answer.optString("date") != target || !answer.optBoolean("show")) return Outcome.DONE
            val localized = AppLanguage.localized(context)
            val body = body(
                localized,
                answer.optInt("totalDone"),
                answer.optInt("totalPossible"),
                answer.optString("headline"),
                answer.optString("footer"),
            )
            if (post(context, localized.getString(R.string.weekly_cheer_title), body)) prefs.edit().putString(SENT, target).commit()
        } else {
            val text = textFor(prefs, target) ?: return Outcome.DONE
            if (post(context, text.title, text.body)) prefs.edit().putString(SENT, target).commit()
        }
        return Outcome.DONE
    }

    /**
     * The card's text: the headline and footer for a quiet or a full week, otherwise "N check-ins in the last 7 days"
     * in [context]'s language.
     */
    fun body(context: Context, totalDone: Int, totalPossible: Int, headline: String, footer: String): String {
        if (totalDone == 0 || totalDone >= totalPossible) return listOf(headline, footer).filter { it.isNotBlank() }.joinToString("\n")
        return context.resources.getQuantityString(R.plurals.weekly_cheer_partial, totalDone, totalDone)
    }

    /**
     * GETs the week with the widget key; the answer on 200, null when a later try may succeed. A 401 erases the key;
     * any other refusal answers an empty object, so nothing is posted.
     */
    internal fun fetch(context: Context, apiBase: String, key: String): JSONObject? {
        val deadline = SystemClock.elapsedRealtime() + CheckInClient.BUDGET_MS
        return CheckInClient.call(deadline) { open ->
            var connection: HttpURLConnection? = null
            try {
                val request = CheckInClient.connect(apiBase, "/api/widget/weekly", key, deadline, open)
                connection = request
                request.requestMethod = "GET"
                val status = request.responseCode
                when {
                    status == HttpURLConnection.HTTP_OK -> JSONObject(CheckInClient.read(request.inputStream, MAX_ANSWER))
                    status == HttpURLConnection.HTTP_UNAUTHORIZED -> JSONObject().also { WidgetKey.erase(context, key) }
                    status == 429 || status >= 500 -> null
                    else -> JSONObject()
                }
            } catch (e: IOException) {
                null
            } catch (e: JSONException) {
                JSONObject()
            } finally {
                connection?.disconnect()
            }
        }
    }

    /**
     * Posts the cheer in its own channel, opening Today on a tap; false when notifications are off. A locked screen
     * shows only the channel's name, never the week's numbers.
     */
    private fun post(context: Context, title: String, body: String): Boolean {
        val manager = NotificationManagerCompat.from(context)
        if (!manager.areNotificationsEnabled()) return false
        val name = AppLanguage.localized(context).getString(R.string.weekly_cheer_channel)
        if (Build.VERSION.SDK_INT >= 26) {
            context.getSystemService(NotificationManager::class.java)
                ?.createNotificationChannel(NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT))
        }
        val locked = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ember)
            .setContentTitle(name)
            .build()
        val open = Intent(context, MainActivity::class.java).setAction(TodayWidget.ACTION_OPEN_TODAY)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_ember)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(WidgetIntents.open(context, JOB_ID, open))
            .setAutoCancel(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(locked)
            .build()
        return try {
            manager.notify(TAG, NOTIFICATION_ID, notification)
            true
        } catch (e: SecurityException) {
            false
        }
    }

    private fun validate(text: Text) {
        if (!WidgetStore.ISO_DATE.matcher(text.date).matches()) throw IllegalArgumentException("date")
        if (text.title.isBlank() || text.title.length > MAX_TITLE) throw IllegalArgumentException("title")
        if (text.body.isBlank() || text.body.length > MAX_BODY) throw IllegalArgumentException("body")
    }

    private fun isoDate(calendar: Calendar): String {
        val format = SimpleDateFormat("yyyy-MM-dd", Locale.US)
        format.timeZone = calendar.timeZone
        return format.format(calendar.time)
    }
}
