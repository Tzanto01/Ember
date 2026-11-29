package app.ember.habits

import android.app.job.JobParameters
import android.app.job.JobService
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Runs [WeeklyCheer.run] off the main thread at the send time. A run that may succeed later is retried with the job's
 * back-off; any other outcome schedules the next Sunday.
 */
class WeeklyCheerJob : JobService() {

    override fun onStartJob(params: JobParameters): Boolean {
        val context = applicationContext
        WORK.execute {
            val outcome = try {
                WeeklyCheer.run(context)
            } catch (e: RuntimeException) {
                WeeklyCheer.Outcome.DONE
            }
            jobFinished(params, outcome == WeeklyCheer.Outcome.RETRY)
            if (outcome == WeeklyCheer.Outcome.DONE) WeeklyCheer.schedule(context)
        }
        return true
    }

    override fun onStopJob(params: JobParameters) = true

    private companion object {
        val WORK: ExecutorService = Executors.newSingleThreadExecutor()
    }
}
