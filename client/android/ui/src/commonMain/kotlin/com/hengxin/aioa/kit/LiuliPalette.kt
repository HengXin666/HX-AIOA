// HX-UI: 无对应件。琉璃取色 (#256): 壁纸缩到 64x64 挑最鲜艳的一格当源色, 经 MCU 派生 M3 五条色调行, 再按琉璃的口径映射成主色, 第三色, 玻璃字色与亚克力底。
// 引擎多用的三色: control = dsh liuli-palette.ts bg3 (alphaComposite(primary, tone 17, 0.11)), outline / outlineVariant = M3 stroke-1 / stroke-2。
// 取色与派生照搬 qqnt-liuli-theme renderer/index.js (chromaticSourceFromCanvas, deriveVars, SURFACE_TONES, SCRIM) 与 dsh-liuli-ui-enhance src/client/liuli-palette.ts。
package com.hengxin.aioa.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import com.materialkolor.palettes.CorePalette
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** 琉璃的一套派生色 (深色): 主色对, 选中容器, 第三色, 玻璃上的三档字色, 三档亚克力底。 */
@Immutable
data class LiuliPalette(
    val source: Color,
    val primary: Color,
    val onPrimary: Color,
    val primaryContainer: Color,
    val onPrimaryContainer: Color,
    val secondary: Color,
    val tertiary: Color,
    val onGlass: Color,
    val onGlass2: Color,
    val onGlass3: Color,
    val outlineVariant: Color,
    val outline: Color,
    val appBg: Color,
    val acrylic: Color,
    val acrylicLow: Color,
    val acrylicHigh: Color,
    val control: Color,
)

// index.js 的 DEFAULT_SOURCE: 取不到够鲜艳的颜色时用它
val LIULI_DEFAULT_SOURCE = Color(0xFF1D9BF0)
private const val SAMPLE = 64
private const val MIN_ALPHA = 128
private const val MIN_L = 35
private const val MAX_L = 220
private const val MID_L = 128
private const val L_PENALTY = 0.4f
private const val MIN_CHROMA = 24
// SURFACE_TONES.dark 与 SCRIM (index.js / liuli-palette.ts)
private const val TONE_APP_BG = 6
private const val TONE_LOW = 10
private const val TONE_MID = 12
private const val TONE_HIGH = 17
private const val TONE_HIGHEST = 22
private const val SCRIM_LOW = 0.05f
private const val SCRIM_MID = 0.08f
private const val SCRIM_HIGH = 0.11f
private const val SCRIM_HIGHEST = 0.14f
// 换壁纸时颜色的过渡: index.js llApplyMode 的 0.5s cubic-bezier(0.4,0,0.2,1)
private const val SHIFT_MS = 500
private val SHIFT_EASE = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)

/** 源色: 缩到 64x64, 跳过半透明与过暗过亮的格, 分数 = 色度 - |亮度 - 128| x 0.4, 取最高; 色度不到 24 用默认源色。 */
fun liuliSource(image: ImageBitmap): Color {
    val small = ImageBitmap(SAMPLE, SAMPLE)
    Canvas(small).drawImageRect(image, IntOffset.Zero, IntSize(image.width, image.height), IntOffset.Zero, IntSize(SAMPLE, SAMPLE), Paint().apply { filterQuality = FilterQuality.Low })
    val px = IntArray(SAMPLE * SAMPLE)
    small.readPixels(px)
    var best = LIULI_DEFAULT_SOURCE.toArgb()
    var bestScore = -1f
    for (p in px) {
        if ((p ushr 24) < MIN_ALPHA) continue
        val r = (p shr 16) and 0xFF
        val g = (p shr 8) and 0xFF
        val b = p and 0xFF
        val hi = max(r, max(g, b))
        val lo = min(r, min(g, b))
        val l = (hi + lo) / 2f
        if (l < MIN_L || l > MAX_L) continue
        val score = (hi - lo) - abs(l - MID_L) * L_PENALTY
        if (score > bestScore) { bestScore = score; best = p }
    }
    val c = Color(best)
    val chroma = (max(c.red, max(c.green, c.blue)) - min(c.red, min(c.green, c.blue))) * 255
    return if (chroma >= MIN_CHROMA) c.copy(alpha = 1f) else LIULI_DEFAULT_SOURCE
}

private fun mix(fg: Color, bg: Color, a: Float) = Color(fg.red * a + bg.red * (1 - a), fg.green * a + bg.green * (1 - a), fg.blue * a + bg.blue * (1 - a))

/** MCU themeFromSourceColor 的深色方案 (CorePalette a1 / a2 / a3 / n1 / n2), 再按 deriveVars 映射。 */
fun liuliPalette(source: Color): LiuliPalette {
    val core = CorePalette.of(source.toArgb())
    fun Int.c() = Color(this)
    val primary = core.a1.tone(80).c()
    val n = { t: Int -> core.n1.tone(t).c() }
    val low = n(TONE_LOW)
    val mid = n(TONE_MID)
    val highest = n(TONE_HIGHEST)
    return LiuliPalette(
        source = source,
        primary = primary,
        onPrimary = core.a1.tone(20).c(),
        primaryContainer = core.a1.tone(30).c(),
        onPrimaryContainer = core.a1.tone(90).c(),
        secondary = core.a2.tone(80).c(),
        tertiary = core.a3.tone(80).c(),
        onGlass = n(90),
        onGlass2 = core.n2.tone(80).c(),
        onGlass3 = core.n2.tone(66).c(),
        outlineVariant = core.n2.tone(30).c(),
        outline = core.n2.tone(60).c(),
        appBg = n(TONE_APP_BG),
        acrylic = mix(primary, mid, SCRIM_MID),
        acrylicLow = mix(primary, low, SCRIM_LOW),
        acrylicHigh = mix(primary, highest, SCRIM_HIGHEST),
        control = mix(primary, n(TONE_HIGH), SCRIM_HIGH),
    )
}

/** 换壁纸时整套颜色平滑过渡 (500ms); 减少动画时直接换。 */
@Composable
fun animateLiuli(p: LiuliPalette?): LiuliPalette? {
    if (p == null) return null
    val still = LocalReduceMotion.current
    return LiuliPalette(
        p.source, s(p.primary, still), s(p.onPrimary, still), s(p.primaryContainer, still), s(p.onPrimaryContainer, still), s(p.secondary, still), s(p.tertiary, still),
        s(p.onGlass, still), s(p.onGlass2, still), s(p.onGlass3, still), s(p.outlineVariant, still), s(p.outline, still), s(p.appBg, still), s(p.acrylic, still), s(p.acrylicLow, still), s(p.acrylicHigh, still),
        s(p.control, still),
    )
}

@Composable
private fun s(c: Color, still: Boolean): Color = if (still) c else animateColorAsState(c, tween(SHIFT_MS, easing = SHIFT_EASE), label = "liuli").value

// 内置壁纸的几团光: 位置与半径按画面比例, 颜色是自定的抽象渐变 (无版权问题)
private data class WallGlow(val x: Float, val y: Float, val r: Float, val color: Color)

private val WALL_BASE = Color(0xFF0C1020)
private val GLOWS = listOf(
    WallGlow(0.18f, 0.16f, 0.62f, Color(0xFF27B2C6)),
    WallGlow(0.92f, 0.34f, 0.55f, Color(0xFF6D4AFF)),
    WallGlow(0.30f, 0.72f, 0.60f, Color(0xFFE0569B)),
    WallGlow(0.86f, 0.94f, 0.50f, Color(0xFF2A7BE4)),
)

/** 内置的抽象渐变壁纸 (自绘): 深底上几团柔光, w x h 像素。 */
fun liuliDefaultWallpaper(w: Int, h: Int): ImageBitmap {
    val img = ImageBitmap(w, h)
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(img), Size(w.toFloat(), h.toFloat())) {
        drawRect(WALL_BASE)
        val unit = max(w, h).toFloat()
        GLOWS.forEach { g ->
            val center = Offset(g.x * w, g.y * h)
            drawCircle(Brush.radialGradient(listOf(g.color, g.color.copy(alpha = 0f)), center, g.r * unit), g.r * unit, center)
        }
    }
    return img
}

/** 调试与说明用: 源色的 #RRGGBB。 */
fun Color.hex(): String = "#" + (toArgb() and 0xFFFFFF).toString(16).padStart(6, '0').uppercase()
