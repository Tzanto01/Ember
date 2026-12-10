package app.ember.habits.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every launch event Ember can produce is in the spec's vocabulary and matches Lookout's event grammar. */
class LaunchEventsTest {

    @Test
    fun everyEventTheBuildersCanProduceIsInTheVocabulary() {
        val bools = listOf(true, false)
        val events = buildList {
            for (cold in bools) for (saved in bools) for (history in bools) for (source in LaunchSource.entries) {
                for (webview in listOf("140.0.7339.207", null, "140 (beta)", "x".repeat(41))) {
                    add(LaunchEvents.launch(cold, saved, source, history, webview))
                }
            }
            LaunchSource.entries.forEach { add(LaunchEvents.newIntent(it)) }
            for (ms in listOf(0L, 820L, 999_999_999L, 1_000_000_000L, -5L)) {
                add(LaunchEvents.pageLoaded(ms))
                add(LaunchEvents.visualState(ms))
                add(LaunchEvents.firstDraw(ms))
                add(LaunchEvents.firstTouch(ms))
                add(LaunchEvents.resumeVisual(ms))
                add(LaunchEvents.resumeFocus(ms))
                add(LaunchEvents.resumeTouch(ms))
                add(LaunchEvents.resumeStop(ms))
                add(LaunchEvents.resumeRecovered(ms))
            }
            StuckThen.entries.forEach { add(LaunchEvents.resumeStuck(it)) }
            for (frame in bools) for (visible in bools) for (main in ResumeMain.entries) for (ms in listOf(0L, -1L)) {
                add(LaunchEvents.resumeWeb(ms, frame, main, visible))
            }
            for (crashed in listOf(true, false, null)) for (priority in listOf(0, 2, null, -1)) {
                RendererThen.entries.forEach { add(LaunchEvents.rendererGone(crashed, priority, it)) }
            }
            IgnoredRoute.entries.forEach { add(LaunchEvents.routeIgnored(it)) }
            for (finishing in bools) for (config in bools) add(LaunchEvents.destroy(finishing, config))
        }

        events.forEach { assertInVocabulary(it) }
    }

    @Test
    fun unknownValuesAreLeftOutAndKeysKeepTheirOrder() {
        assertEquals(
            "launch cold=true saved=false source=notification history=false",
            LaunchEvents.launch(cold = true, saved = false, source = LaunchSource.NOTIFICATION, history = false, webview = "1 2"),
        )
        assertEquals("renderer_gone then=finish", LaunchEvents.rendererGone(null, null, RendererThen.FINISH))
        assertEquals("page_loaded", LaunchEvents.pageLoaded(-1))
        assertEquals("route_ignored reason=rejected", LaunchEvents.routeIgnored(IgnoredRoute.MOMENT_OTHER_PACKAGE))
    }

    /** The same literal strings are the accepted cases of the API's `DiagnosticsVocabularyTests.The_resume_events_are_kept`. */
    @Test
    fun theResumeEventsHaveTheApisKeyOrder() {
        assertEquals(
            listOf(
                "resume_focus ms=40", "resume_touch ms=1200", "resume_stop ms=60000", "resume_stuck then=recreate",
                "resume_stuck then=none", "resume_recovered ms=850",
                "resume_web ms=120 frame=true main=filled visible=true",
                "resume_web ms=1000 frame=false main=none visible=false",
            ),
            listOf(
                LaunchEvents.resumeFocus(40), LaunchEvents.resumeTouch(1_200), LaunchEvents.resumeStop(60_000),
                LaunchEvents.resumeStuck(StuckThen.RECREATE), LaunchEvents.resumeStuck(StuckThen.NONE),
                LaunchEvents.resumeRecovered(850),
                LaunchEvents.resumeWeb(120, frame = true, main = ResumeMain.FILLED, visible = true),
                LaunchEvents.resumeWeb(1_000, frame = false, main = ResumeMain.NONE, visible = false),
            ),
        )
    }

    companion object {
        private val LOOKOUT = Regex("""^[a-z_]{1,40}( [a-z_]{1,20}=[\w.:-]{1,40}){0,8}$""")
        private const val BOOL = "(true|false)"
        private const val SOURCE = "(user|notification|system)"
        private const val INT = "[0-9]{1,9}"
        private val VOCABULARY = listOf(
            "launch( cold=$BOOL)?( saved=$BOOL)?( source=$SOURCE)?( history=$BOOL)?( webview=[0-9A-Za-z._-]{1,40})?",
            "new_intent( source=$SOURCE)?",
            "page_loaded( ms=$INT)?",
            "visual_state( ms=$INT)?",
            "first_draw( ms=$INT)?",
            "first_touch( ms=$INT)?",
            "resume_visual( ms=$INT)?",
            "resume_focus( ms=$INT)?",
            "resume_touch( ms=$INT)?",
            "resume_stop( ms=$INT)?",
            "resume_stuck( then=(recreate|none))?",
            "resume_recovered( ms=$INT)?",
            "resume_web( ms=$INT)?( frame=$BOOL)?( main=(filled|empty|none))?( visible=$BOOL)?",
            "renderer_gone( crashed=$BOOL)?( priority=$INT)?( then=(recreate|finish|none))?",
            "route_ignored( reason=(restoring|no_bridge|from_history|rejected))?",
            "destroy( finishing=$BOOL)?( config_change=$BOOL)?",
        ).map(::Regex)

        /** Fails unless [event] is one of the spec's vocabulary events and matches Lookout's grammar. */
        fun assertInVocabulary(event: String) {
            assertTrue(event, LOOKOUT.matches(event))
            assertTrue(event, VOCABULARY.any { it.matches(event) })
        }
    }
}
