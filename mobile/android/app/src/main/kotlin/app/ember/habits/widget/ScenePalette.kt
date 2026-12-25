package app.ember.habits.widget

import java.util.Calendar

/** The scene's four times of day and the color text on its sky takes. */
internal enum class DayPhase(val ink: Int) {
    DAWN(0xFF2A2130.toInt()),
    DAY(0xFF2A2130.toInt()),
    DUSK(0xFFFAF7F1.toInt()),
    NIGHT(0xFFFAF7F1.toInt());

    companion object {
        /** The time of day at [hour] (0 to 23): dawn from 5, day from 9, dusk from 16, night from 21. */
        fun at(hour: Int) = when (hour) {
            in 5..8 -> DAWN
            in 9..15 -> DAY
            in 16..20 -> DUSK
            else -> NIGHT
        }

        /** The device's current time of day. */
        fun now() = at(Calendar.getInstance().get(Calendar.HOUR_OF_DAY))
    }
}

/**
 * The scene's colors per Ember theme and [DayPhase], the same in light and dark, from the web theme tokens
 * (`--{phase}-sky-1..3`, `--{phase}-land-1..3`) as ARGB ints: the sky from its top to the horizon, then the far hills,
 * the middle hills with their pines and the near ground.
 */
internal object ScenePalette {

    const val SKY_TOP = 0
    const val SKY_MIDDLE = 1
    const val SKY_HORIZON = 2
    const val FAR = 3
    const val MIDDLE = 4
    const val NEAR = 5

    /** One row of colors per phase, in [DayPhase] order. */
    private val HEARTHLIGHT = arrayOf(
        argb(0xFFE4CAE8, 0xFFFFD8C1, 0xFFFFEAB6, 0xFFDFB1AC, 0xFFBB8A86, 0xFF6C4F6E),
        argb(0xFFBADEF0, 0xFFD5F2F3, 0xFFFEF3D6, 0xFFB0D4C3, 0xFF8BB492, 0xFF4A6D51),
        argb(0xFF3F2F64, 0xFF834A87, 0xFFF6A157, 0xFF6E4371, 0xFF482E53, 0xFF271C33),
        argb(0xFF141026, 0xFF281D3D, 0xFF4E3459, 0xFF312442, 0xFF22182F, 0xFF130D1B),
    )
    private val FIELDNOTES = arrayOf(
        argb(0xFFCCDDEE, 0xFFF6E5CF, 0xFFFBEDCD, 0xFFC5C7AD, 0xFF8F9E81, 0xFF445D44),
        argb(0xFFCCE2EF, 0xFFDFF0E6, 0xFFF9F3DE, 0xFFBFCDB2, 0xFF8CA883, 0xFF426143),
        argb(0xFF263C57, 0xFF555C7A, 0xFFDEB77A, 0xFF2D5557, 0xFF233F33, 0xFF16261B),
        argb(0xFF0C1723, 0xFF132633, 0xFF234042, 0xFF1E332B, 0xFF15241C, 0xFF0B140E),
    )
    private val TIDEPOOL = arrayOf(
        argb(0xFFC6D4F3, 0xFFCAE7F3, 0xFFFEEDC9, 0xFF9FC4DA, 0xFF639CAE, 0xFF215B6B),
        argb(0xFFAEDDF0, 0xFFCEEFF3, 0xFFE1F9F7, 0xFF9ACFD5, 0xFF5FAAAE, 0xFF17606B),
        argb(0xFF213459, 0xFF4E5788, 0xFFE4AF72, 0xFF265173, 0xFF0F3A50, 0xFF0A2230),
        argb(0xFF031222, 0xFF022439, 0xFF084551, 0xFF07303E, 0xFF05202C, 0xFF051119),
    )
    private val MARIGOLD = arrayOf(
        argb(0xFFE5CCF8, 0xFFFFDEB2, 0xFFFFE98A, 0xFFF5C076, 0xFFDA943F, 0xFF53446E),
        argb(0xFF9BDCF6, 0xFFC3F3EF, 0xFFFFEEA0, 0xFFEBD96E, 0xFF8FBB5F, 0xFF2E663C),
        argb(0xFF32296A, 0xFF744593, 0xFFFFB831, 0xFF62488C, 0xFF3B3066, 0xFF1D1B36),
        argb(0xFF0E0E27, 0xFF1D1B44, 0xFF3D3564, 0xFF2B284F, 0xFF1C1A35, 0xFF150E06),
    )

    private fun argb(vararg colors: Long) = IntArray(colors.size) { colors[it].toInt() }

    /** The colors of [theme] (unknown or missing is Hearthlight) at [phase], indexed by the constants above. */
    fun of(theme: String?, phase: DayPhase): IntArray {
        val phases = when (theme) {
            "fieldnotes" -> FIELDNOTES
            "tidepool" -> TIDEPOOL
            "marigold" -> MARIGOLD
            else -> HEARTHLIGHT
        }
        return phases[phase.ordinal].clone()
    }
}
