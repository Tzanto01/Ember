package app.ember.habits.widget

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.os.Build
import android.util.DisplayMetrics
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.PathParser
import androidx.core.graphics.createBitmap
import kotlin.math.roundToInt

/**
 * The landscape behind the Today widget's header: the web scene's sky, hills and pines in [theme]'s colors at [phase].
 * The header's text stands above [TEXT_BOTTOM_DP], where the sky is still between its first two colors. Each size is
 * drawn once, so all sizes of a render share one bitmap in the RemoteViews.
 */
internal class SceneBand(theme: String?, private val phase: DayPhase, private val metrics: DisplayMetrics) {

    private val colors = ScenePalette.of(theme, phase)
    private val drawn = HashMap<Pair<Float, Float>, Bitmap>()

    /**
     * The band at [height] dp for a widget [width] dp wide, which centers and crops it. On API 31+ the widget's outline
     * clips its corners and one wide band serves every width; below, the band is as wide as the widget and has the top
     * corners cut into it.
     */
    fun bitmap(width: Float, height: Float): Bitmap {
        val rounded = Build.VERSION.SDK_INT < 31
        val size = (if (rounded) width else WIDTH_DP) to height
        return drawn.getOrPut(size) { draw(size.first, height, rounded) }
    }

    private fun draw(width: Float, height: Float, rounded: Boolean): Bitmap {
        val density = metrics.density
        val bitmap = createBitmap((width * density).roundToInt(), (height * density).roundToInt())
        bitmap.density = metrics.densityDpi
        val canvas = Canvas(bitmap)
        canvas.scale(density, density)
        if (rounded) {
            val card = Path()
            card.addRoundRect(0f, 0f, width, height + CORNER_DP, CORNER_DP, CORNER_DP, Path.Direction.CW)
            canvas.clipPath(card)
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val sky = intArrayOf(
            colors[ScenePalette.SKY_TOP],
            colors[ScenePalette.SKY_MIDDLE],
            colors[ScenePalette.SKY_HORIZON],
        )
        val stops = floatArrayOf(0f, TEXT_BOTTOM_DP / height, 0.85f)
        paint.shader = LinearGradient(0f, 0f, 0f, height, sky, stops, Shader.TileMode.CLAMP)
        canvas.drawRect(0f, 0f, width, height, paint)
        paint.shader = null

        val landTop = if (height > WidgetPlan.BAND_DP) HIGH_LAND_DP else LOW_LAND_DP
        val wide = maxOf(width, WIDTH_DP)
        val scaleX = wide / VIEW_WIDTH
        val scaleY = (height - landTop) / (VIEW_HEIGHT - PEAK)
        canvas.translate((width - wide) / 2, 0f)
        if (height > WidgetPlan.BAND_DP) light(canvas, paint)
        val land = Matrix().apply {
            setScale(scaleX, scaleY)
            postTranslate(0f, landTop - PEAK * scaleY)
        }
        fun hills(path: Path, color: Int) {
            paint.color = colors[color]
            canvas.drawPath(Path().apply { path.transform(land, this) }, paint)
        }
        hills(FAR, ScenePalette.FAR)
        hills(MIDDLE, ScenePalette.MIDDLE)
        for ((x, y, tall) in PINES) {
            val pine = Matrix().apply {
                setScale(tall * PINE_SCALE, tall * PINE_SCALE * (height / HIGH_DP + 1) / 2)
                postTranslate(x * scaleX, landTop + (y - PEAK) * scaleY + 1)
            }
            canvas.drawPath(Path().apply { PINE.transform(pine, this) }, paint)
        }
        hills(NEAR, ScenePalette.NEAR)
        return bitmap
    }

    /** The sun low over the hills, or at night a thin moon and a few stars, all below the header's text. */
    private fun light(canvas: Canvas, paint: Paint) {
        val night = phase == DayPhase.NIGHT
        val y = if (night) MOON_Y else SUN_Y
        val radius = if (night) MOON_RADIUS else SUN_RADIUS
        val color = if (phase == DayPhase.DUSK) DUSK_SUN else PALE_LIGHT
        val halo = ColorUtils.setAlphaComponent(color, if (night) 0x30 else 0x80)
        val clear = ColorUtils.setAlphaComponent(color, 0)
        paint.shader = RadialGradient(ORB_X, y, radius * 2, halo, clear, Shader.TileMode.CLAMP)
        canvas.drawCircle(ORB_X, y, radius * 2, paint)
        paint.shader = null
        paint.color = color
        val orb = Path().apply { addCircle(ORB_X, y, radius, Path.Direction.CW) }
        if (night) {
            val shadow = Path().apply { addCircle(ORB_X - 3, y - 1.5f, radius, Path.Direction.CW) }
            orb.op(shadow, Path.Op.DIFFERENCE)
            for ((starX, starY, size) in STARS) canvas.drawCircle(starX, starY, size, paint)
        }
        canvas.drawPath(orb, paint)
    }

    companion object {
        /** Wider than a phone's widgets; a wider widget enlarges it. */
        const val WIDTH_DP = 420f

        /** Where the header's text ends. */
        const val TEXT_BOTTOM_DP = 30f

        private const val HIGH_DP = WidgetPlan.HIGH_BAND_DP.toFloat()
        private const val CORNER_DP = 16f
        private const val LOW_LAND_DP = 29f
        private const val HIGH_LAND_DP = 42f

        /** The hills' own box, as in the web scene, and the height of their highest peak in it. */
        private const val VIEW_WIDTH = 1200f
        private const val VIEW_HEIGHT = 300f
        private const val PEAK = 126f

        private val FAR = path(
            "M0 196C120 150 210 168 320 176C450 186 540 122 680 128C800 134 860 176 960 166C1060 156 1110 132 1200 146V300H0Z",
        )
        private val MIDDLE = path("M0 226C150 190 260 220 400 212C560 202 640 186 780 196C930 206 1040 196 1200 220V300H0Z")
        private val NEAR = path("M0 262C180 236 330 262 520 252C720 242 880 236 1200 250V300H0Z")

        /** A pine one unit tall, standing on 0, 0. */
        private val PINE = path(
            "M0 0l.3 -.38h-.12l.24 -.32h-.1l.2 -.3l.2 .3h-.1l.24 .32h-.12l.3 .38Z",
        )
        private const val PINE_SCALE = 0.3f

        /** Each pine's place on the middle hills and its height. */
        private val PINES = arrayOf(
            Triple(724f, 196f, 32f),
            Triple(744f, 196f, 46f),
            Triple(772f, 197f, 36f),
            Triple(1040f, 206f, 44f),
            Triple(1066f, 208f, 58f),
            Triple(1098f, 210f, 42f),
            Triple(1124f, 213f, 52f),
            Triple(1156f, 216f, 38f),
        )

        private const val ORB_X = 196f
        private const val SUN_Y = 46f
        private const val SUN_RADIUS = 8f
        private const val MOON_Y = 38f
        private const val MOON_RADIUS = 6f
        private const val PALE_LIGHT = 0xFFFFF6D8.toInt()
        private const val DUSK_SUN = 0xFFFFCF87.toInt()

        /** Each star's place and radius. */
        private val STARS = arrayOf(
            Triple(38f, 44f, 0.6f),
            Triple(96f, 40f, 0.7f),
            Triple(128f, 48f, 0.9f),
            Triple(158f, 39f, 0.6f),
            Triple(236f, 38f, 0.7f),
            Triple(330f, 44f, 0.8f),
            Triple(384f, 38f, 0.6f),
        )

        private fun path(data: String): Path = PathParser.createPathFromPathData(data)
    }
}
