package app.ember.habits

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageInfo
import android.os.Bundle
import android.os.Looper
import android.view.MotionEvent
import android.webkit.RenderProcessGoneDetail
import android.webkit.ServiceWorkerClient
import android.webkit.ServiceWorkerController
import android.webkit.ServiceWorkerWebSettings
import android.webkit.WebView
import app.ember.habits.diagnostics.LaunchEventsTest
import app.ember.habits.diagnostics.RecordFile
import app.ember.habits.plugin.EmberDiagnosticsPlugin
import app.ember.habits.plugin.EmberWidgetPlugin
import app.ember.habits.widget.WidgetStore
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ActivityController
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.ShadowLog
import org.robolectric.shadows.ShadowSystemClock
import org.robolectric.shadows.ShadowWebView
import org.robolectric.util.ReflectionHelpers
import java.io.File
import java.time.Duration

/**
 * How launches reach the web app: a moment door on a cold start is the pending launch action, on a warm one an
 * `openMoment` event; a validated widget tap is a `widgetTap` event; replayed, restored and foreign launches do
 * nothing; a dead WebView renderer recreates the activity once and then gives up; a return whose presented page
 * doesn't present again within two seconds recreates the activity, at most once in thirty; the launch log names extras but
 * never their values; the WebView fills with Ember's background before content and is redrawn on every return to the
 * foreground and every window focus gain; the on-device launch log records the
 * diagnostics vocabulary, including when the first page became visible, drew and was first touched. Runs the real Capacitor bridge, so the web app's side is a listener on the EmberWidget plugin.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], shadows = [NoServiceWorkers::class])
class MainActivityTest {

    /** A plugin call that records what the plugin resolves it with. */
    private class Call(data: JSObject = JSObject()) : PluginCall(null, "EmberWidget", "test", "test", data) {
        val resolved = ArrayList<JSObject?>()
        override fun resolve(data: JSObject?) {
            resolved.add(data)
        }
        override fun resolve() {
            resolved.add(null)
        }
    }

    private val context get() = RuntimeEnvironment.getApplication()

    @Before
    fun setUp() {
        shadowOf(context).declareActionUnbindable("android.support.customtabs.action.CustomTabsService")
        MainActivity.rendererGoneAt = null
        MainActivity.stuckRecreatedAt = null
        MainActivity.recoveryPendingAt = null
        File(context.noBackupFilesDir, "diagnostics-launches.json").delete()
        ShadowWebView.setCurrentWebViewPackage(
            PackageInfo().apply {
                packageName = "com.google.android.webview"
                versionName = "140.0.0.0"
            },
        )
    }

    private fun start(intent: Intent, saved: Bundle? = null): ActivityController<MainActivity> =
        Robolectric.buildActivity(MainActivity::class.java, intent).create(saved)

    private fun ActivityController<MainActivity>.plugin() =
        get().bridge.getPlugin("EmberWidget").instance as EmberWidgetPlugin

    private fun ActivityController<MainActivity>.launchAction(): Any? {
        val call = Call()
        plugin().takeLaunchAction(call)
        return call.resolved.single()!!.get("action").takeUnless { it == JSONObject.NULL }
    }

    /** What the web app hears on [event] once it listens, retained events included. */
    private fun ActivityController<MainActivity>.listen(event: String): Call {
        val call = Call(JSObject().put("eventName", event))
        plugin().addListener(call)
        return call
    }

    /**
     * The WebView's render process dies, as Android reports it to the bridge's client, and the main thread then runs
     * what that scheduled; true when the death was handled.
     */
    private fun ActivityController<MainActivity>.rendererGone(): Boolean {
        val bridge = get().bridge
        val handled = bridge.webViewClient.onRenderProcessGone(
            bridge.webView,
            object : RenderProcessGoneDetail() {
                override fun didCrash() = true
                override fun rendererPriorityAtExit() = 0
            },
        )
        shadowOf(Looper.getMainLooper()).idle()
        return handled
    }

    /** The launch events recorded for diagnostics, oldest first, each checked against the vocabulary. */
    private fun events(): List<String> =
        RecordFile.launches(context).read(System.currentTimeMillis()).map { it.getString(RecordFile.EVENT) }
            .onEach(LaunchEventsTest::assertInVocabulary)

    private fun launcher() = Intent(Intent.ACTION_MAIN).setComponent(ComponentName(context, MainActivity::class.java))

    private fun moment(component: ComponentName? = ComponentName(context, MainActivity::class.java)) =
        Intent(MainActivity.ACTION_OPEN_MOMENT).setComponent(component)

    private fun today(): String {
        val host = TodayHost()
        host.today(host.habit(2, "Walk"))
        return host.token
    }

    private fun tap(token: String) = Intent(TodayWidget.ACTION_CHECK_IN)
        .setComponent(ComponentName(context, MainActivity::class.java))
        .putExtra("habitId", uuid(2))
        .putExtra("date", WidgetStore.current(context)!!.getString("date"))
        .putExtra("userId", "user-1")
        .putExtra("token", token)

    @Test
    fun aMomentDoorOnAColdStartIsTheLaunchActionOnce() {
        val app = start(moment())

        assertEquals("moment", app.launchAction())
        assertNull(app.launchAction())
        assertEquals(emptyList<JSObject?>(), app.listen("openMoment").resolved)
    }

    @Test
    fun aMomentDoorWhileRunningOpensTheMoment() {
        val app = start(launcher())
        val opened = app.listen("openMoment")

        app.newIntent(moment())

        assertEquals(1, opened.resolved.size)
        assertNull(app.launchAction())
    }

    @Test
    fun launchesReplayedFromRecentsOrARestoredActivityAreIgnored() {
        val fromHistory = moment().addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        assertNull(start(fromHistory).launchAction())
        assertNull(start(moment(), Bundle()).launchAction())

        val app = start(launcher())
        val opened = app.listen("openMoment")
        app.newIntent(moment().addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        assertEquals(0, opened.resolved.size)
    }

    @Test
    fun aMomentDoorMustNameThisActivity() {
        val app = start(launcher())
        val opened = app.listen("openMoment")

        app.newIntent(moment(null))
        app.newIntent(moment(ComponentName("com.example.other", MainActivity::class.java.name)))
        app.newIntent(moment(ComponentName(context, TodayWidget::class.java)))

        assertEquals(0, opened.resolved.size)
    }

    @Test
    fun onlyAValidatedWidgetTapReachesTheAppEvenOnAColdStart() {
        val token = today()

        val cold = start(tap(token))
        val coldTaps = cold.listen("widgetTap").resolved
        assertEquals(1, coldTaps.size)
        assertEquals(uuid(2), coldTaps[0]!!.getString("habitId"))
        assertEquals("user-1", coldTaps[0]!!.getString("userId"))

        val warm = start(launcher())
        val taps = warm.listen("widgetTap")
        warm.newIntent(tap("0".repeat(32)))
        assertEquals(0, taps.resolved.size)
        warm.newIntent(tap(token))
        assertEquals(1, taps.resolved.size)
    }

    @Test
    fun aDeadRendererRecreatesTheActivityWithoutReplayingTheLaunch() {
        val app = start(moment())
        val first = app.get()
        val deadWebView = first.bridge.webView
        assertEquals("moment", app.launchAction())

        assertTrue(app.rendererGone())

        assertNull(deadWebView.parent)
        assertNotSame(first, app.get())
        assertTrue(first.isDestroyed)
        assertFalse(app.get().isFinishing)
        assertNull(app.launchAction())
    }

    @Test
    fun aSecondRendererDeathWithinTheWindowFinishesInsteadOfLooping() {
        val app = start(launcher())
        assertTrue(app.rendererGone())
        val recreated = app.get()

        ShadowSystemClock.advanceBy(Duration.ofMillis(MainActivity.RENDERER_RETRY_WINDOW_MS / 2))
        assertTrue(app.rendererGone())

        assertTrue(recreated.isFinishing)
        assertSame(recreated, app.get())
    }

    @Test
    fun aRendererDeathAfterTheWindowRecreatesAgain() {
        val app = start(launcher())
        assertTrue(app.rendererGone())
        val recreated = app.get()

        ShadowSystemClock.advanceBy(Duration.ofMillis(MainActivity.RENDERER_RETRY_WINDOW_MS))
        assertTrue(app.rendererGone())

        assertNotSame(recreated, app.get())
        assertFalse(app.get().isFinishing)
    }

    @Test
    fun aRendererDeathWhileFinishingDoesNotBringTheActivityBack() {
        val app = start(launcher())
        val leaving = app.get()
        leaving.finish()

        assertTrue(app.rendererGone())

        assertSame(leaving, app.get())
        assertTrue(leaving.isFinishing)
    }

    @Test
    fun theLaunchLogNamesExtrasButNeverTheirValues() {
        val token = today()
        val date = WidgetStore.current(context)!!.getString("date")
        ShadowLog.clear()

        val app = start(tap(token))
        app.newIntent(tap(token).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        app.newIntent(launcher())
        app.newIntent(
            Intent("forged\nrenderer gone").setComponent(ComponentName(context, MainActivity::class.java))
                .addCategory("cat\rgory").putExtra("key\nname", 1),
        )
        app.newIntent(tap("0".repeat(32)))

        val lines = ShadowLog.getLogsForTag(MainActivity.LOG_TAG).map { it.msg }
        val launch = lines.singleOrNull { it.startsWith("launch ") }
        assertNotNull(lines.toString(), launch)
        assertTrue(launch, launch!!.contains("component=app.ember.habits.MainActivity"))
        assertTrue(launch, launch.contains("extras=[date, habitId, token, userId]"))
        assertTrue(launch, launch.contains("saved=false history=false"))
        assertEquals(4, lines.count { it.startsWith("newIntent ") })
        assertTrue(lines.toString(), lines.none { '\n' in it || '\r' in it })
        assertTrue(lines.toString(), "route ignored reason=from history" in lines)
        assertTrue(lines.toString(), "route ignored reason=invalid widget tap" in lines)
        assertEquals(lines.toString(), 2, lines.count { it.startsWith("route ignored ") })
        for (value in listOf(token, "user-1", date)) {
            assertTrue("$value leaked into $lines", lines.none { value in it })
        }
    }

    @Test
    fun theLaunchLogNamesTheSourceButNothingTheIntentCarries() {
        val token = today()
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(ComponentName(context, MainActivity::class.java))

        start(home)
        start(moment(), Bundle())
        val app = start(tap(token))
        app.newIntent(Intent(Intent.ACTION_VIEW).setComponent(ComponentName(context, MainActivity::class.java)))
        app.newIntent(moment())
        app.newIntent(launcher())

        val events = events()
        val launches = events.filter { it.startsWith("launch ") }
        assertEquals(3, launches.size)
        assertTrue(launches[0], launches[0].matches(Regex("launch cold=(true|false) saved=false source=user history=false webview=140.0.0.0")))
        assertTrue(launches[1], launches[1].startsWith("launch cold=false saved=true source=notification history=false"))
        assertTrue(launches[2], launches[2].startsWith("launch cold=false saved=false source=user history=false"))
        assertEquals(
            listOf("new_intent source=system", "new_intent source=notification", "new_intent source=system"),
            events.filter { it.startsWith("new_intent ") },
        )
        assertTrue(events.toString(), "route_ignored reason=restoring" in events)
        assertTrue(events.toString(), events.none { token in it || "user-1" in it })
    }

    @Test
    fun aLauncherTapIsNoRouteAndLogsNothingAboutRouting() {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(ComponentName(context, MainActivity::class.java))
        ShadowLog.clear()

        val app = start(home)
        app.newIntent(home)
        start(home, Bundle())

        assertTrue(events().toString(), events().none { it.startsWith("route_ignored") })
        val lines = ShadowLog.getLogsForTag(MainActivity.LOG_TAG).map { it.msg }
        assertTrue(lines.toString(), lines.none { it.startsWith("route ignored") })
    }

    @Test
    fun rejectedAndReplayedLaunchesAndDestroyAreRecorded() {
        today()
        val app = start(launcher())
        app.newIntent(moment(ComponentName("com.example.other", MainActivity::class.java.name)))
        app.newIntent(tap("0".repeat(32)))
        app.newIntent(moment().addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY))
        app.pause().stop().destroy()

        val events = events()
        assertEquals(2, events.count { it == "route_ignored reason=rejected" })
        assertTrue(events.toString(), "route_ignored reason=from_history" in events)
        assertEquals("destroy finishing=false config_change=false", events.last())
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, FullyLoadedWebView::class])
    fun theFirstPageLoadAfterCreateIsRecordedOnce() {
        val app = start(launcher())
        val bridge = app.get().bridge

        repeat(2) { bridge.webViewClient.onPageFinished(bridge.webView, "https://localhost/") }

        val loads = events().filter { it.startsWith("page_loaded") }
        assertEquals(1, loads.size)
        assertTrue(loads[0], loads[0].matches(Regex("page_loaded ms=[0-9]{1,9}")))
    }

    @Test
    fun theWebViewFillsWithEmbersBackgroundBeforeAnyContent() {
        val activity = start(launcher()).get()

        assertEquals(activity.getColor(R.color.ember_background), shadowOf(activity.bridge.webView).backgroundColor)
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun theWindowsFirstDrawAfterThePageCommitIsRecordedOnce() {
        val app = start(launcher()).start().resume().visible()
        val bridge = app.get().bridge
        draw(bridge.webView)

        ShadowSystemClock.advanceBy(Duration.ofMillis(640))
        repeat(2) { bridge.webViewClient.onPageCommitVisible(bridge.webView, "https://localhost/") }
        ShadowSystemClock.advanceBy(Duration.ofMillis(60))
        repeat(2) { draw(bridge.webView) }

        assertAtLeastMs(700, events().filter { it.startsWith("first_draw") }.single(), "first_draw")
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun theVisualStateOfTheFirstCommittedPageIsRecordedOnce() {
        val app = start(launcher())
        val bridge = app.get().bridge

        repeat(2) { bridge.webViewClient.onPageCommitVisible(bridge.webView, "https://localhost/") }
        ShadowSystemClock.advanceBy(Duration.ofMillis(900))
        Shadow.extract<VisualStateWebView>(bridge.webView).ready()

        assertEquals(listOf("visual_state ms=900"), events().filter { it.startsWith("visual_state") })
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun everyReturnToTheForegroundRedrawsTheWebViewAndRecordsWhenItsStateIsReady() {
        val app = start(launcher()).start().resume().visible()
        val webView = app.get().bridge.webView
        app.pause().stop()

        for ((i, readyAfterResumeMs) in listOf(250L, 20L).withIndex()) {
            shadowOf(webView).clearWasInvalidated()
            app.restart()
            ShadowSystemClock.advanceBy(Duration.ofMillis(200))
            app.start().resume()
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("redrawn on return ${i + 1}", shadowOf(webView).wasInvalidated())

            ShadowSystemClock.advanceBy(Duration.ofMillis(readyAfterResumeMs))
            shadowOf(webView).clearWasInvalidated()
            Shadow.extract<VisualStateWebView>(webView).ready()
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("redrawn once ready on return ${i + 1}", shadowOf(webView).wasInvalidated())
            app.pause().stop()
        }

        assertEquals(listOf("resume_visual ms=450", "resume_visual ms=220"), events().filter { it.startsWith("resume_visual") })
    }

    @Test
    fun aReturnRecordsItsFirstFocusTouchAndStopOnceAndTheColdFirstTouchStaysOnce() {
        val app = start(launcher()).start().resume().visible()
        val activity = app.get()
        touchDown(activity)
        app.pause().stop()

        app.restart()
        ShadowSystemClock.advanceBy(Duration.ofMillis(100))
        app.start().resume()
        repeat(2) { activity.onWindowFocusChanged(true) }
        ShadowSystemClock.advanceBy(Duration.ofMillis(400))
        repeat(2) { touchDown(activity) }
        ShadowSystemClock.advanceBy(Duration.ofMillis(1_500))
        app.pause().stop()

        val events = events()
        assertEquals(1, events.count { it.startsWith("first_touch") })
        assertEquals(
            listOf("resume_focus ms=100", "resume_touch ms=500", "resume_stop ms=2000"),
            events.filter { it.startsWith("resume_") && !it.startsWith("resume_visual") },
        )
    }

    /** A finger goes down on [activity], and the main thread then runs what that scheduled. */
    private fun touchDown(activity: MainActivity) {
        activity.dispatchTouchEvent(MotionEvent.obtain(0, 0, MotionEvent.ACTION_DOWN, 123f, 456f, 0))
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aReturnsVisualStateArrivingAfterALaterReturnIsNotRecorded() {
        val app = start(launcher()).start().resume().visible()
        app.pause().stop()

        app.restart().start().resume().pause().stop()
        ShadowSystemClock.advanceBy(Duration.ofMillis(5_000))
        app.restart().start().resume()
        ShadowSystemClock.advanceBy(Duration.ofMillis(300))
        Shadow.extract<VisualStateWebView>(app.get().bridge.webView).ready()
        shadowOf(Looper.getMainLooper()).idle()

        assertEquals(listOf("resume_visual ms=300"), events().filter { it.startsWith("resume_visual") })
    }

    @Test
    fun everyWindowFocusGainRedrawsTheWebView() {
        val activity = start(launcher()).start().resume().visible().get()

        repeat(2) {
            activity.onWindowFocusChanged(false)
            shadowOf(activity.bridge.webView).clearWasInvalidated()
            activity.onWindowFocusChanged(true)
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("redrawn on focus ${it + 1}", shadowOf(activity.bridge.webView).wasInvalidated())
        }
    }

    @Test
    fun theFirstTouchRecordsOnlyItsTimeAndOnlyOnce() {
        val activity = start(launcher()).start().resume().visible().get()

        ShadowSystemClock.advanceBy(Duration.ofMillis(3_100))
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP, MotionEvent.ACTION_DOWN)) {
            activity.dispatchTouchEvent(MotionEvent.obtain(0, 0, action, 123f, 456f, 0))
        }
        shadowOf(Looper.getMainLooper()).idle()

        assertAtLeastMs(3_100, events().filter { it.startsWith("first_touch") }.single(), "first_touch")
    }

    /** [event] is `[name] ms=N` with nothing else in it, and N counts at least [ms] since create. */
    private fun assertAtLeastMs(ms: Long, event: String, name: String) {
        val match = Regex("$name ms=([0-9]{1,9})").matchEntire(event)
        assertNotNull(event, match)
        assertTrue(event, match!!.groupValues[1].toLong() >= ms)
    }

    /** The window [webView] sits in draws a frame, and the main thread then runs what that scheduled. */
    private fun draw(webView: WebView) {
        ReflectionHelpers.callInstanceMethod<Unit>(webView.viewTreeObserver, "dispatchOnDraw")
        shadowOf(Looper.getMainLooper()).idle()
    }

    private val looper get() = shadowOf(Looper.getMainLooper())

    /** The activity's first page commits and its visual state is ready, as on a cold start that presented. */
    private fun ActivityController<MainActivity>.present(): ActivityController<MainActivity> {
        val bridge = get().bridge
        bridge.webViewClient.onPageCommitVisible(bridge.webView, "https://localhost/")
        Shadow.extract<VisualStateWebView>(bridge.webView).ready()
        looper.idle()
        return this
    }

    /** Ember goes to the background and comes back to the same activity. */
    private fun ActivityController<MainActivity>.leaveAndReturn(): ActivityController<MainActivity> =
        pause().stop().restart().start().resume()

    private fun stuckEvents() = events().filter { it.startsWith("resume_stuck") }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aReturnWhoseWebViewNeverPresentsIsRecreatedOnceAfterTwoSecondsWithoutReplayingTheLaunch() {
        val app = start(moment()).start().resume().visible().present()
        val first = app.get()
        assertEquals("moment", app.launchAction())

        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS - 1))
        assertSame(first, app.get())
        looper.idleFor(Duration.ofMillis(1))

        assertNotSame(first, app.get())
        assertTrue(first.isDestroyed)
        assertFalse(app.get().isFinishing)
        assertNull(app.launchAction())
        assertEquals(listOf("resume_stuck then=recreate"), stuckEvents())
        assertTrue(events().toString(), events().none { it.startsWith("resume_stop") })
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aReturnThatPresentsWithinTwoSecondsKeepsItsActivity() {
        val app = start(launcher()).start().resume().visible().present()
        val activity = app.get()

        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(1_900))
        Shadow.extract<VisualStateWebView>(activity.bridge.webView).ready()
        looper.idleFor(Duration.ofMillis(1_100))

        assertSame(activity, app.get())
        assertEquals(emptyList<String>(), stuckEvents())
        assertEquals(listOf("resume_visual ms=1900"), events().filter { it.startsWith("resume_visual") })
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aReturnLeftWithinTwoSecondsIsNeverStuck() {
        val app = start(launcher()).start().resume().visible().present()
        val activity = app.get()

        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(1_000))
        app.pause().stop()
        looper.idleFor(Duration.ofMillis(3_000))

        assertSame(activity, app.get())
        assertEquals(emptyList<String>(), stuckEvents())
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aPausedReturnIsCheckedOnlyOnceItIsResumedAgain() {
        val app = start(launcher()).start().resume().visible().present()
        val activity = app.get()

        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(1_000))
        app.pause()
        looper.idleFor(Duration.ofMillis(3_000))
        assertSame(activity, app.get())
        assertEquals(emptyList<String>(), stuckEvents())

        app.resume()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))
        assertNotSame(activity, app.get())
        assertEquals(listOf("resume_stuck then=recreate"), stuckEvents())
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aReturnToAPageThatNeverPresentedArmsNothing() {
        val app = start(launcher()).start().resume().visible()
        val activity = app.get()

        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(3_000))
        assertSame(activity, app.get())
        assertEquals(emptyList<String>(), stuckEvents())

        Shadow.extract<VisualStateWebView>(activity.bridge.webView).ready()
        looper.idle()
        assertEquals(listOf("resume_visual ms=3000"), events().filter { it.startsWith("resume_visual") })
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun theActivityRecreatedForAStuckReturnRecordsWhenItsPagePresentedOnce() {
        val app = start(launcher()).start().resume().visible().present()
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))

        ShadowSystemClock.advanceBy(Duration.ofMillis(300))
        app.present()
        app.present()

        assertAtLeastMs(300, events().filter { it.startsWith("resume_recovered") }.single(), "resume_recovered")
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aRendererDeathDuringAReturnRecreatesWithoutRecordingTheReturnsStop() {
        val app = start(launcher()).start().resume().visible().present()
        app.leaveAndReturn()

        assertTrue(app.rendererGone())

        assertEquals(1, events().count { it.startsWith("renderer_gone") })
        assertTrue(events().toString(), events().none { it.startsWith("resume_stop") })
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aStuckReturnWithinThirtySecondsOfARendererRecoveryRecordsNoneAndKeepsItsActivity() {
        val app = start(launcher()).start().resume().visible()
        assertTrue(app.rendererGone())
        val recreated = app.get()
        app.present()

        ShadowSystemClock.advanceBy(Duration.ofMillis(10_000))
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))

        assertSame(recreated, app.get())
        assertFalse(recreated.isFinishing)
        assertEquals(listOf("resume_stuck then=none"), stuckEvents())
        assertTrue(events().toString(), events().none { it.startsWith("resume_recovered") })
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aSecondStuckReturnRecreatesOnlyThirtySecondsAfterTheFirstRecreate() {
        val app = start(launcher()).start().resume().visible().present()
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))
        val recreated = app.get().also { app.present() }

        ShadowSystemClock.advanceBy(Duration.ofMillis(10_000))
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))
        assertSame(recreated, app.get())
        assertFalse(recreated.isFinishing)

        ShadowSystemClock.advanceBy(Duration.ofMillis(MainActivity.RENDERER_RETRY_WINDOW_MS))
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))
        assertNotSame(recreated, app.get())
        assertEquals(
            listOf("resume_stuck then=recreate", "resume_stuck then=none", "resume_stuck then=recreate"),
            stuckEvents(),
        )
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aRendererDeathAfterAStuckRecreateRecreatesAndOnlyASecondOneFinishes() {
        val app = start(launcher()).start().resume().visible().present()
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS))
        val afterStuck = app.get()

        ShadowSystemClock.advanceBy(Duration.ofMillis(5_000))
        assertTrue(app.rendererGone())
        val afterRenderer = app.get()
        assertNotSame(afterStuck, afterRenderer)
        assertFalse(afterRenderer.isFinishing)

        ShadowSystemClock.advanceBy(Duration.ofMillis(5_000))
        assertTrue(app.rendererGone())
        assertTrue(afterRenderer.isFinishing)
        assertEquals(
            listOf("renderer_gone crashed=true priority=0 then=recreate", "renderer_gone crashed=true priority=0 then=finish"),
            events().filter { it.startsWith("renderer_gone") },
        )
    }

    @Test
    @Config(shadows = [NoServiceWorkers::class, VisualStateWebView::class])
    fun aRendererDeathWhileAStuckRecreateIsPendingNeitherFinishesNorRecreatesAgain() {
        val app = start(launcher()).start().resume().visible().present()
        val first = app.get()
        app.leaveAndReturn()
        looper.idleFor(Duration.ofMillis(MainActivity.STUCK_MS - 1))
        looper.runOneTask()
        assertSame(first, app.get())
        assertEquals(listOf("resume_stuck then=recreate"), stuckEvents())

        assertTrue(app.rendererGone())

        assertNotSame(first, app.get())
        assertFalse(first.isFinishing)
        assertFalse(app.get().isFinishing)
        assertEquals(2, events().count { it.startsWith("launch ") })
        assertEquals(listOf("renderer_gone crashed=true priority=0 then=none"), events().filter { it.startsWith("renderer_gone") })
    }

    @Test
    fun theWebsMarkThroughThePluginIsRecordedOncePerReturnAndOnlyWithKnownValues() {
        val app = start(launcher()).start().resume().visible()
        val plugin = app.get().bridge.getPlugin("EmberDiagnostics").instance as EmberDiagnosticsPlugin
        fun mark(main: Any, frame: Any = true, visible: Any = true): Call {
            val call = Call(JSObject().put("frame", frame).put("main", main).put("visible", visible))
            plugin.markResume(call)
            looper.idle()
            return call
        }

        val beforeAnyReturn = mark("filled")
        app.pause().stop().restart()
        ShadowSystemClock.advanceBy(Duration.ofMillis(120))
        app.start().resume()
        val calls = listOf(mark("/today"), mark("filled", frame = "maybe"), mark("filled"), mark("empty", frame = false))

        assertEquals(listOf("resume_web ms=120 frame=true main=filled visible=true"), events().filter { it.startsWith("resume_web") })
        (calls + beforeAnyReturn).forEach { assertEquals(1, it.resolved.size) }
    }

    @Test
    fun rendererDeathsRecordRecreateAndThenFinish() {
        val app = start(launcher())
        app.rendererGone()
        app.rendererGone()

        assertEquals(
            listOf("renderer_gone crashed=true priority=0 then=recreate", "renderer_gone crashed=true priority=0 then=finish"),
            events().filter { it.startsWith("renderer_gone") },
        )
    }
}


/** Robolectric has no service worker controller; Capacitor only registers a client with it. */
@Implements(ServiceWorkerController::class)
class NoServiceWorkers {
    companion object {
        @JvmStatic
        @Implementation
        @Suppress("DEPRECATION")
        fun getInstance(): ServiceWorkerController = object : ServiceWorkerController() {
            override fun getServiceWorkerWebSettings(): ServiceWorkerWebSettings = throw UnsupportedOperationException()
            override fun setServiceWorkerClient(client: ServiceWorkerClient?) = Unit
        }
    }
}

/** A WebView whose page always reports fully loaded, as Capacitor checks before it tells listeners a page loaded. */
@Implements(WebView::class)
class FullyLoadedWebView : ShadowWebView() {
    @Implementation
    protected fun getProgress() = 100
}

/** A WebView that holds the visual state callbacks posted to it until [ready] reports that state drawable. */
@Implements(WebView::class)
class VisualStateWebView : ShadowWebView() {
    private val pending = ArrayList<Pair<Long, WebView.VisualStateCallback>>()

    @Implementation
    protected fun postVisualStateCallback(requestId: Long, callback: WebView.VisualStateCallback) {
        pending.add(requestId to callback)
    }

    fun ready() {
        val ready = pending.toList()
        pending.clear()
        ready.forEach { (id, callback) -> callback.onComplete(id) }
    }
}
