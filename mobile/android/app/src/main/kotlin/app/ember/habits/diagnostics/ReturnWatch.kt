package app.ember.habits.diagnostics

/**
 * What one activity's returns from the background did, as launch events: each return records when its visual state was
 * ready, when its window got focus, when it was first touched, what the web app saw, and when it stopped, each at most
 * once and in ms since the return. A return ends when it stops or the next return starts; a visual state that arrives after a later return
 * started records nothing, one that arrives after its own return stopped still records. A watched return whose visual
 * state never came is [stuck] once. Times are on one monotonic clock, `SystemClock.elapsedRealtime` in the app.
 */
internal class ReturnWatch {

    private var generation = 0
    private var returnedAt = 0L
    private var watched = false
    private var visualFired = false
    private var focused = false
    private var touched = false
    private var webMarked = false
    private var stopped = false
    private var stuckFired = false

    /**
     * Starts a return at [now] and answers its generation, which [visual] needs. Only a [watched] return, one whose
     * visual state was asked for on a page that had already presented, can be [pending] and [stuck].
     */
    fun returned(now: Long, watched: Boolean): Int {
        generation++
        returnedAt = now
        this.watched = watched
        visualFired = false
        focused = false
        touched = false
        webMarked = false
        stopped = false
        stuckFired = false
        return generation
    }

    /** True while the current return is watched, still waits for its visual state, runs and was not found stuck. */
    fun pending(): Boolean = generation > 0 && watched && !visualFired && !stopped && !stuckFired

    /** True once for the current return while it is [pending]: its visual state is overdue. */
    fun stuck(): Boolean {
        if (!pending()) return false
        stuckFired = true
        return true
    }

    /** `resume_visual` the first time return [generation]'s visual state is ready, while no later return started. */
    fun visual(generation: Int, now: Long): String? {
        if (generation == 0 || generation != this.generation || visualFired) return null
        visualFired = true
        return LaunchEvents.resumeVisual(now - returnedAt)
    }

    /** `resume_focus` the first time this return's window gets focus. */
    fun focus(now: Long): String? {
        if (!open() || focused) return null
        focused = true
        return LaunchEvents.resumeFocus(now - returnedAt)
    }

    /** `resume_touch` the first time this return is touched. */
    fun touch(now: Long): String? {
        if (!open() || touched) return null
        touched = true
        return LaunchEvents.resumeTouch(now - returnedAt)
    }

    /** `resume_web` the first time the web app marks what this return's page showed. */
    fun web(now: Long, frame: Boolean, main: ResumeMain, visible: Boolean): String? {
        if (!open() || webMarked) return null
        webMarked = true
        return LaunchEvents.resumeWeb(now - returnedAt, frame, main, visible)
    }

    /** `resume_stop` when this return stops, which ends it. */
    fun stop(now: Long): String? {
        if (!open()) return null
        stopped = true
        return LaunchEvents.resumeStop(now - returnedAt)
    }

    private fun open() = generation > 0 && !stopped
}
