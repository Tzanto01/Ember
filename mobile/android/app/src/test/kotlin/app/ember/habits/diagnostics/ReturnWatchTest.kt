package app.ember.habits.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Each return records its visual state, first focus, first touch and stop once, in ms since the return. */
class ReturnWatchTest {

    private val watch = ReturnWatch()

    @Test
    fun aReturnRecordsEachKindOnceInMsSinceTheReturn() {
        val generation = watch.returned(1_000)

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
    fun nothingIsRecordedBeforeTheFirstReturn() {
        assertNull(watch.visual(0, 10))
        assertNull(watch.focus(10))
        assertNull(watch.touch(10))
        assertNull(watch.stop(10))
    }

    @Test
    fun aVisualStateArrivingAfterALaterReturnStartedRecordsNothing() {
        val first = watch.returned(0)
        val second = watch.returned(5_000)

        assertNull(watch.visual(first, 5_300))
        assertEquals("resume_visual ms=300", watch.visual(second, 5_300))
    }

    @Test
    fun aStoppedReturnRecordsNoMoreFocusOrTouchButStillItsLateVisualState() {
        val generation = watch.returned(0)
        watch.stop(400)

        assertNull(watch.focus(500))
        assertNull(watch.touch(500))
        assertEquals("resume_visual ms=900", watch.visual(generation, 900))
    }

    @Test
    fun theNextReturnRecordsEveryKindAgain() {
        val first = watch.returned(0)
        watch.visual(first, 10)
        watch.focus(10)
        watch.touch(10)
        watch.stop(10)

        val second = watch.returned(100)

        assertEquals(
            listOf("resume_visual ms=5", "resume_focus ms=6", "resume_touch ms=7", "resume_stop ms=8"),
            listOf(watch.visual(second, 105), watch.focus(106), watch.touch(107), watch.stop(108)),
        )
    }
}
