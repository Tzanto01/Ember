package app.ember.habits.widget

import kotlin.math.pow
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScenePaletteTest {

    @Test
    fun theDayTurnsAtFiveNineSixteenAndTwentyOne() {
        val turns = (0..23).filter { DayPhase.at(it) != DayPhase.at((it + 23) % 24) }
        assertEquals(listOf(5, 9, 16, 21), turns)
        assertEquals(
            listOf(DayPhase.DAWN, DayPhase.DAY, DayPhase.DUSK, DayPhase.NIGHT),
            turns.map(DayPhase::at),
        )
    }

    @Test
    fun textIsReadableOnTheUpperSkyInEveryThemeAndPhase() {
        for (theme in SCENE_THEMES) {
            for (phase in DayPhase.entries) {
                val colors = ScenePalette.of(theme, phase)
                for (sky in listOf(ScenePalette.SKY_TOP, ScenePalette.SKY_MIDDLE)) {
                    val contrast = contrast(phase.ink, colors[sky])
                    assertTrue("$theme $phase sky $sky: $contrast", contrast >= 4.5)
                }
            }
        }
    }

    @Test
    fun everyThemeAndPhaseHasItsOwnSceneAndAnUnknownThemeIsHearthlight() {
        val scenes = SCENE_THEMES.flatMap { theme -> DayPhase.entries.map { ScenePalette.of(theme, it).toList() } }
        assertEquals(scenes.size, scenes.toSet().size)
        for (phase in DayPhase.entries) {
            assertArrayEquals(ScenePalette.of("hearthlight", phase), ScenePalette.of(null, phase))
        }
    }
}

internal val SCENE_THEMES = listOf("hearthlight", "fieldnotes", "tidepool", "marigold")

/** The WCAG contrast ratio of two opaque ARGB colors. */
internal fun contrast(a: Int, b: Int): Double {
    fun luminance(color: Int): Double {
        val (red, green, blue) = listOf(16, 8, 0).map {
            val channel = (color shr it and 0xFF) / 255.0
            if (channel <= 0.04045) channel / 12.92 else ((channel + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue
    }
    val (dark, light) = listOf(luminance(a), luminance(b)).sorted()
    return (light + 0.05) / (dark + 0.05)
}
