package app.ember.habits.widget

import android.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The drawn band itself, with real graphics. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36])
class SceneBandTest {

    private val metrics = RuntimeEnvironment.getApplication().resources.displayMetrics
    private val heights = listOf(WidgetPlan.BAND_DP, WidgetPlan.HIGH_BAND_DP).map { it.toFloat() }

    @Test
    fun theHeaderTextStaysReadableOnTheDrawnSceneInEveryThemeAndPhase() {
        for (theme in SCENE_THEMES) {
            for (phase in DayPhase.entries) {
                for (height in heights) {
                    val band = SceneBand(theme, phase, metrics).bitmap(250f, height)
                    val worst = (0 until band.width - FIRE_DP).minOf { x ->
                        (0 until SceneBand.TEXT_BOTTOM_DP.toInt()).minOf { contrast(phase.ink, band.getPixel(x, it)) }
                    }
                    assertTrue("$theme $phase $height: $worst", worst >= 4.5)
                }
            }
        }
    }

    @Test
    fun onApi31OneBandServesEveryWidth() {
        val scene = SceneBand("hearthlight", DayPhase.DUSK, metrics)
        assertSame(scene.bitmap(110f, 44f), scene.bitmap(250f, 44f))
    }

    @Test
    @Config(sdk = [30])
    fun belowApi31TheBandIsAsWideAsTheWidgetWithRoundTopCorners() {
        for (width in listOf(110, 250, 600)) {
            val band = SceneBand("hearthlight", DayPhase.DUSK, metrics).bitmap(width.toFloat(), 44f)
            assertEquals(width, band.width)
            assertEquals(listOf(0, 0), listOf(0, width - 1).map { Color.alpha(band.getPixel(it, 0)) })
            assertEquals(listOf(255, 255), listOf(0, width - 1).map { Color.alpha(band.getPixel(it, 43)) })
        }
    }

    private companion object {
        /** The end of the band the fire stands on, free of text. */
        const val FIRE_DP = 48
    }
}
