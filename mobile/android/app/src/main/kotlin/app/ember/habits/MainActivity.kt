package app.ember.habits

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.annotation.VisibleForTesting
import androidx.core.app.ActivityCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import app.ember.habits.diagnostics.CrashRecorder
import app.ember.habits.diagnostics.IgnoredRoute
import app.ember.habits.diagnostics.LaunchEvents
import app.ember.habits.diagnostics.LaunchSource
import app.ember.habits.diagnostics.RecordFile
import app.ember.habits.diagnostics.RendererThen
import app.ember.habits.diagnostics.ResumeMain
import app.ember.habits.diagnostics.ReturnWatch
import app.ember.habits.diagnostics.StuckThen
import app.ember.habits.plugin.BackupFilePlugin
import app.ember.habits.plugin.EmberDiagnosticsPlugin
import app.ember.habits.plugin.EmberWidgetPlugin
import app.ember.habits.plugin.FlavorPlugins
import app.ember.habits.plugin.PrintPagePlugin
import app.ember.habits.widget.DayReminders
import com.getcapacitor.BridgeActivity
import com.getcapacitor.WebViewListener
import org.json.JSONObject
import java.io.IOException

/** The Capacitor activity hosting the web app, with Ember's plugins and the moment and widget launches routed to it. */
class MainActivity : BridgeActivity() {

    private var restoring = false
    private var starting = false
    private var createdAt = 0L
    private var pageLoaded = false
    private var committed = false
    private val watch = ReturnWatch()
    private var touched = false
    private var recreating = false
    private var recoveringSince: Long? = null
    private val handler = Handler(Looper.getMainLooper())
    private val stuckCheck = Runnable(::checkStuck)
    private val launches by lazy { RecordFile.launches(applicationContext) }

    override fun onCreate(savedInstanceState: Bundle?) {
        CrashRecorder.install(this)
        createdAt = SystemClock.elapsedRealtime()
        recoveringSince = recoveryPendingAt?.takeIf { createdAt - it < RENDERER_RETRY_WINDOW_MS }
        recoveryPendingAt = null
        val cold = !processStarted
        Log.i(LOG_TAG, describe("launch", intent, cold = cold, saved = savedInstanceState != null))
        record(
            LaunchEvents.launch(
                cold = cold,
                saved = savedInstanceState != null,
                source = LaunchSource.of(intent),
                history = fromHistory(intent),
                webview = webViewVersion(),
            ),
        )
        processStarted = true
        registerPlugin(EmberWidgetPlugin::class.java)
        registerPlugin(BackupFilePlugin::class.java)
        registerPlugin(PrintPagePlugin::class.java)
        registerPlugin(EmberDiagnosticsPlugin::class.java)
        registerPlugins(FlavorPlugins.all())
        bridgeBuilder.addWebViewListener(
            object : WebViewListener() {
                override fun onPageLoaded(webView: WebView) {
                    if (pageLoaded) return
                    pageLoaded = true
                    record(LaunchEvents.pageLoaded(sinceCreate()))
                }

                override fun onPageCommitVisible(view: WebView, url: String?) = presentFirstCommit(view)

                override fun onRenderProcessGone(webView: WebView, detail: RenderProcessGoneDetail?) =
                    recover(webView, detail)
            },
        )
        restoring = savedInstanceState != null
        starting = true
        super.onCreate(savedInstanceState)
        starting = false
        restoring = false
        bridge?.webView?.setBackgroundColor(getColor(R.color.ember_background))
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                /** Goes back in the web history, or at the app's root moves Ember to the background. */
                override fun handleOnBackPressed() {
                    val bridge = bridge
                    if (bridge != null && bridge.webView.canGoBack()) bridge.webView.goBack() else moveTaskToBack(true)
                }
            },
        )
    }

    /**
     * On the first page commit after create, nudges [webView] to redraw ([nudgeRedraw]) and records when its visual
     * state was ready and when the window first drew a frame after the commit, the nudged one included. An activity
     * recreated for a stuck return also records how long after that recreate its page presented. Records are written
     * after the frame, never inside its draw pass.
     */
    private fun presentFirstCommit(webView: WebView) {
        if (committed) return
        committed = true
        webView.viewTreeObserver.addOnDrawListener(
            object : ViewTreeObserver.OnDrawListener {
                private var drawn = false

                override fun onDraw() {
                    if (drawn) return
                    drawn = true
                    val event = LaunchEvents.firstDraw(sinceCreate())
                    webView.post {
                        webView.viewTreeObserver.removeOnDrawListener(this)
                        record(event)
                    }
                }
            },
        )
        nudgeRedraw(webView) {
            record(LaunchEvents.visualState(sinceCreate()))
            val since = recoveringSince ?: return@nudgeRedraw
            recoveringSince = null
            val event = LaunchEvents.resumeRecovered(SystemClock.elapsedRealtime() - since)
            webView.post { record(event) }
        }
    }

    /**
     * Asks [webView] to redraw now and again once its visual state is ready, then runs [ready]. A WebView coming back
     * to the foreground can otherwise show only its background until something else invalidates it.
     */
    private fun nudgeRedraw(webView: WebView, ready: () -> Unit) {
        webView.postInvalidate()
        if (!visualStateCallbacks()) return
        WebViewCompat.postVisualStateCallback(webView, 0L) {
            ready()
            webView.postInvalidate()
        }
    }

    private fun visualStateCallbacks() = WebViewFeature.isFeatureSupported(WebViewFeature.VISUAL_STATE_CALLBACK)

    /**
     * On every return from the background, nudges the WebView to redraw and records when its visual state was ready
     * ([ReturnWatch]), after that frame. A return to a page that had presented is watched: [onResume] arms [checkStuck]
     * until that visual state comes.
     */
    override fun onRestart() {
        super.onRestart()
        val webView = bridge?.webView
        val watched = webView != null && committed && visualStateCallbacks()
        val generation = watch.returned(SystemClock.elapsedRealtime(), watched)
        webView ?: return
        nudgeRedraw(webView) {
            val event = watch.visual(generation, SystemClock.elapsedRealtime()) ?: return@nudgeRedraw
            handler.removeCallbacks(stuckCheck)
            webView.post { record(event) }
        }
    }

    /** While resumed, a watched return gets [STUCK_MS] for its visual state; leaving, pausing or a fresh resume resets it. */
    override fun onResume() {
        super.onResume()
        handler.removeCallbacks(stuckCheck)
        if (watch.pending()) handler.postDelayed(stuckCheck, STUCK_MS)
    }

    override fun onPause() {
        handler.removeCallbacks(stuckCheck)
        super.onPause()
    }

    /**
     * A return whose visual state is overdue: recreates the activity so a fresh WebView presents, unless it is finishing,
     * already recreating, changing configuration or its WebView isn't shown, or the process recovered from a stuck
     * return or a renderer death within [RENDERER_RETRY_WINDOW_MS]. Never finishes; records what it did.
     */
    private fun checkStuck() {
        if (!watch.stuck()) return
        val now = SystemClock.elapsedRealtime()
        val webView = bridge?.webView
        val recovered = listOfNotNull(rendererGoneAt, stuckRecreatedAt).any { now - it < RENDERER_RETRY_WINDOW_MS }
        val then = if (!isFinishing && !recreating && !isChangingConfigurations && webView != null &&
            webView.isAttachedToWindow && webView.isShown && !recovered
        ) StuckThen.RECREATE else StuckThen.NONE
        Log.i(LOG_TAG, "resume stuck then=${then.code}")
        record(LaunchEvents.resumeStuck(then))
        if (then == StuckThen.NONE) return
        stuckRecreatedAt = now
        recoveryPendingAt = now
        recreateOnce()
    }

    /** Recreates this activity; a recreating activity never finishes or recreates again ([recover], [checkStuck]). */
    private fun recreateOnce() {
        recreating = true
        ActivityCompat.recreate(this)
    }

    /** Redraws the WebView on every focus gain and records a return's first one. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) return
        bridge?.webView?.postInvalidate()
        watch.focus(SystemClock.elapsedRealtime())?.let(::recordAfterDispatch)
    }

    /** Records the activity's first touch and each return's first touch, never inside the touch dispatch. */
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            if (!touched) {
                touched = true
                recordAfterDispatch(LaunchEvents.firstTouch(sinceCreate()))
            }
            watch.touch(SystemClock.elapsedRealtime())?.let(::recordAfterDispatch)
        }
        return super.dispatchTouchEvent(event)
    }

    /** Records what the web app's page showed after the current return ([EmberDiagnosticsPlugin.markResume]), once. */
    internal fun webResumed(frame: Boolean, main: ResumeMain, visible: Boolean) {
        watch.web(SystemClock.elapsedRealtime(), frame, main, visible)?.let(::record)
    }

    /** Ends the return; a recreate's stop is already said by its `resume_stuck` or `renderer_gone` and `destroy`. */
    override fun onStop() {
        super.onStop()
        handler.removeCallbacks(stuckCheck)
        val stop = watch.stop(SystemClock.elapsedRealtime())
        if (!recreating) stop?.let(::record)
    }

    private fun recordAfterDispatch(event: String) {
        window.decorView.post { record(event) }
    }

    private fun sinceCreate() = SystemClock.elapsedRealtime() - createdAt

    /**
     * Replaces a WebView whose render process died or was killed by recreating the activity, so Ember never stays
     * blank. A second renderer death within [RENDERER_RETRY_WINDOW_MS] of the last one finishes the activity instead of
     * looping, and an activity that is already finishing or recreating is left to it.
     */
    private fun recover(webView: WebView, detail: RenderProcessGoneDetail?): Boolean {
        handler.removeCallbacks(stuckCheck)
        val now = SystemClock.elapsedRealtime()
        val again = rendererGoneAt?.let { now - it < RENDERER_RETRY_WINDOW_MS } == true
        rendererGoneAt = now
        val crashed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail?.didCrash() else null
        val priority = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail?.rendererPriorityAtExit() else null
        val then = when {
            isFinishing || recreating -> RendererThen.NONE
            again -> RendererThen.FINISH
            else -> RendererThen.RECREATE
        }
        Log.i(LOG_TAG, "renderer gone crashed=$crashed priorityAtExit=$priority then=${then.code}")
        record(LaunchEvents.rendererGone(crashed, priority, then))
        (webView.parent as? ViewGroup)?.removeView(webView)
        when (then) {
            RendererThen.RECREATE -> recreateOnce()
            RendererThen.FINISH -> finish()
            RendererThen.NONE -> Unit
        }
        return true
    }

    override fun onNewIntent(intent: Intent) {
        if (!starting) {
            Log.i(LOG_TAG, describe("newIntent", intent, cold = false, saved = false))
            record(LaunchEvents.newIntent(LaunchSource.of(intent)))
        }
        DayReminders.doneTapped(applicationContext, intent)
        super.onNewIntent(intent)
        route(intent, starting)
    }

    override fun onDestroy() {
        handler.removeCallbacks(stuckCheck)
        if (isFinishing) recoveryPendingAt = null
        Log.i(LOG_TAG, "destroy finishing=$isFinishing changingConfigurations=$isChangingConfigurations")
        record(LaunchEvents.destroy(finishing = isFinishing, configChange = isChangingConfigurations))
        super.onDestroy()
    }

    /**
     * Hands a moment door or a validated widget tap to the EmberWidget plugin. Capacitor also routes the launch intent
     * here during `super.onCreate`; there a moment becomes the pending launch action, later an `openMoment` event.
     * An intent that is neither, such as a launcher tap, is no route and passes silently. Intents replayed from recents
     * or a restored activity, moments not aimed at this activity, and widget taps [TodayWidget.validTap] rejects, are
     * ignored.
     */
    private fun route(intent: Intent, cold: Boolean) {
        if (intent.action != ACTION_OPEN_MOMENT && intent.action !in TodayWidget.TAP_ACTIONS) return
        val bridge = bridge
        if (restoring) return ignored(IgnoredRoute.RESTORING)
        if (bridge == null) return ignored(IgnoredRoute.NO_BRIDGE)
        if (fromHistory(intent)) return ignored(IgnoredRoute.FROM_HISTORY)
        val plugin = bridge.getPlugin("EmberWidget")?.instance as? EmberWidgetPlugin
            ?: return ignored(IgnoredRoute.NO_WIDGET_PLUGIN)
        if (intent.action == ACTION_OPEN_MOMENT) {
            val component = intent.component ?: return ignored(IgnoredRoute.MOMENT_WITHOUT_COMPONENT)
            if (component.packageName != packageName) return ignored(IgnoredRoute.MOMENT_OTHER_PACKAGE)
            if (MainActivity::class.java.name != component.className) return ignored(IgnoredRoute.MOMENT_OTHER_ACTIVITY)
            if (cold) plugin.pendMoment() else plugin.openMoment()
            return
        }
        val tap = TodayWidget.validTap(this, intent) ?: return ignored(IgnoredRoute.NO_VALID_TAP)
        plugin.tap(tap)
    }

    private fun ignored(reason: IgnoredRoute) {
        Log.i(LOG_TAG, "route ignored reason=${reason.log}")
        record(LaunchEvents.routeIgnored(reason))
    }

    /** Adds [event] to the on-device launch log for "Send diagnostics"; a failed write never disturbs the launch. */
    private fun record(event: String) {
        val now = System.currentTimeMillis()
        try {
            launches.append(JSONObject().put(RecordFile.AT, now).put(RecordFile.EVENT, event), now)
        } catch (e: IOException) {
        } catch (e: RuntimeException) {
        }
    }

    /** The WebView provider's version name, or null when it is unknown or unreadable. */
    private fun webViewVersion(): String? =
        try {
            WebViewCompat.getCurrentWebViewPackage(this)?.versionName
        } catch (e: RuntimeException) {
            null
        }

    companion object {
        internal const val ACTION_OPEN_MOMENT = "app.ember.habits.OPEN_MOMENT"
        internal const val RENDERER_RETRY_WINDOW_MS = 30_000L
        internal const val STUCK_MS = 2_000L
        internal const val LOG_TAG = "EmberLaunch"
        private const val MAX_LOGGED_LENGTH = 120

        private var processStarted = false

        /** When this process last saw Ember's renderer die, on the [SystemClock.elapsedRealtime] clock. */
        @VisibleForTesting
        internal var rendererGoneAt: Long? = null

        /** When this process last recreated the activity for a stuck return, on the same clock. */
        @VisibleForTesting
        internal var stuckRecreatedAt: Long? = null

        /** When a stuck return's recreate was asked for that no new activity has taken yet, on the same clock. */
        @VisibleForTesting
        internal var recoveryPendingAt: Long? = null

        private fun fromHistory(intent: Intent) = (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0

        /**
         * One diagnostic line about [intent]: its action, categories, flags, component class, whether it carries data,
         * and only the names of its extras, never a value, a URI or anything else the sender put in it. The strings a
         * sender chooses are cut short and lose control characters, so they cannot forge further log lines.
         */
        private fun describe(event: String, intent: Intent, cold: Boolean, saved: Boolean): String {
            val flags = "0x%08x".format(intent.flags)
            val categories = intent.categories?.map(::plain)?.sorted().orEmpty()
            val extras = runCatching { intent.extras?.keySet()?.map(::plain)?.sorted().orEmpty().toString() }
                .getOrDefault("unreadable")
            return "$event action=${intent.action?.let(::plain)} categories=$categories flags=$flags " +
                "component=${intent.component?.className?.let(::plain)} data=${intent.data != null} extras=$extras " +
                "cold=$cold saved=$saved history=${fromHistory(intent)}"
        }

        private fun plain(text: String) =
            text.take(MAX_LOGGED_LENGTH).map { if (it.isISOControl()) '?' else it }.joinToString("")
    }
}
