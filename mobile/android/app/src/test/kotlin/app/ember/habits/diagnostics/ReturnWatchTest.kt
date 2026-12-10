package app.ember.habits.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Each return records its visual state, first focus, first touch and stop once, in ms since the return; a watched
 * return whose visual state never came is stuck once.
 */
class ReturnWatchTest {

    private val watch = ReturnWatch()

    @Test
    fun aReturnRecordsEachKindOnceInMsSinceTheReturn() {
        val generation = watch.returned(1_000, watched = true)

        assertEquals("resume_visual ms=20", watch.visual(generation, 1_020))
        assertEquals("resume_focus ms=100", watch.focus(1_100))
        assertEquals("resume_touch ms=500", watch.touch(1_500))
        assertNull(watch.visual(generation, 1_600))
        assertNull(watch.focus(1_600))
        assertNull(watch.touch(1_600))
        assertEquals("resume_stop ms=60000", watch.stop(61_000))
        assertNull(watch.stop(62_000))
    }

    @Test
    fun nothingIsRecordedOrStuckBeforeTheFirstReturn() {
        assertNull(watch.visual(0, 10))
        assertNull(watch.focus(10))
        assertNull(watch.touch(10))
        assertNull(watch.stop(10))
        assertFalse(watch.stuck())
    }

    @Test
    fun aVisualStateArrivingAfterALaterReturnStartedRecordsNothing() {
        val first = watch.returned(0, watched = true)
        val second = watch.returned(5_000, watched = true)

        assertNull(watch.visual(first, 5_300))
        assertEquals("resume_visual ms=300", watch.visual(second, 5_300))
    }

    @Test
    fun aStoppedReturnRecordsNoMoreFocusOrTouchButStillItsLateVisualState() {
        val generation = watch.returned(0, watched = true)
        watch.stop(400)

        assertNull(watch.focus(500))
        assertNull(watch.touch(500))
        assertEquals("resume_visual ms=900", watch.visual(generation, 900))
    }

    @Test
    fun theNextReturnRecordsEveryKindAgain() {
        val first = watch.returned(0, watched = true)
        watch.visual(first, 10)
        watch.focus(10)
        watch.touch(10)
        watch.stop(10)

        val second = watch.returned(100, watched = true)

        assertEquals(
            listOf("resume_visual ms=5", "resume_focus ms=6", "resume_touch ms=7", "resume_stop ms=8"),
            listOf(watch.visual(second, 105), watch.focus(106), watch.touch(107), watch.stop(108)),
        )
    }

    @Test
    fun theWebsMarkIsRecordedOncePerRunningReturn() {
        assertNull(watch.web(0, frame = true, main = ResumeMain.FILLED, visible = true))

        watch.returned(1_000, watched = true)
        assertEquals(
            "resume_web ms=120 frame=true main=filled visible=true",
            watch.web(1_120, frame = true, main = ResumeMain.FILLED, visible = true),
        )
        assertNull(watch.web(1_200, frame = false, main = ResumeMain.EMPTY, visible = false))

        watch.returned(2_000, watched = true)
        watch.stop(2_100)
        assertNull(watch.web(2_200, frame = true, main = ResumeMain.FILLED, visible = true))
    }

    @Test
    fun aWatchedReturnWithoutItsVisualStateIsStuckOnceAndTheNextReturnCanBeAgain() {
        watch.returned(0, watched = true)

        assertTrue(watch.pending())
        assertTrue(watch.stuck())
        assertFalse(watch.pending())
        assertFalse(watch.stuck())

        watch.returned(100, watched = true)
        assertTrue(watch.stuck())
    }

    @Test
    fun aReturnIsNeverStuckOnceItsVisualStateCameOrItStoppedOrWhenUnwatched() {
        val presented = watch.returned(0, watched = true)
        watch.visual(presented, 10)
        assertFalse(watch.stuck())

        watch.returned(100, watched = true)
        watch.stop(200)
        assertFalse(watch.stuck())

        watch.returned(300, watched = false)
        assertFalse(watch.pending())
        assertFalse(watch.stuck())
    }

    @Test
    fun aSupersededReturnsLateVisualStateDoesNotClearTheCurrentOnesWait() {
        val first = watch.returned(0, watched = true)
        watch.returned(100, watched = true)

        watch.visual(first, 150)

        assertTrue(watch.stuck())
    }
}
