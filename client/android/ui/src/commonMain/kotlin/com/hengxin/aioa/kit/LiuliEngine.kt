// HX-UI: 无对应件。琉璃引擎 (#267): 每个控件按它身后的实际背景算出自己的样子。
// 算法照搬 qqnt-liuli-theme: 玻璃 = backdrop-filter blur(σ) saturate(s) 取身后像素 + rgba(acrylic, α) 叠色 (assets/liuli.css 21-22, 59-62, 142-147);
// 字色按 WCAG 对比度挑, 不够 4.5 换黑白 (renderer/index.js 1047-1090); 身后亮度按 sRGB -> Y 估算 (index.js 5389-5420)。细节见 docs/design/ui-spec/liuli-engine.md。
package com.hengxin.aioa.kit

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// 取样场的边长上限 (像素); 模糊 18px 以上, 细节再多也被糊掉
private const val FIELD_MAX = 96
// index.js 1078 / 1088: 正文与辅助字的对比度下限
const val LIULI_MIN_CONTRAST = 4.5f
// index.js 1094-1095: 辅助字先按 84% / 76% 混入底色, 不够再往字色靠, 每步 2%
private const val SUPPORT_2 = 0.84f
private const val SUPPORT_3 = 0.76f
private const val SUPPORT_STEP = 0.02f

/**
 * 玻璃配方: 叠色取哪一种亚克力, 透明度, 自己取样时的模糊与饱和, 描边与投影。
 * blurPx = 0 的件不自己取样 (dsh settings-menu-material.ts 95-98: 子控件保留各自的叠色, 噪声, 描边与对比, 不再对同一背景重新取样)。
 */
@Immutable
data class LiuliRecipe(
    val tint: LiuliTint,
    val alpha: Float,
    val blurPx: Float = 0f,
    val saturation: Float = 1f,
    val edge: LiuliEdge = LiuliEdge.None,
    val shadow: LiuliDepth = LiuliDepth.None,
)

/** 叠色: 亚克力三档 (index.js deriveVars 的 --ll-acrylic / -high, dsh --liuli-control-rgb = bg3), 主色, 主色容器, 玻璃上的字色, 不叠。 */
enum class LiuliTint { Acrylic, AcrylicHigh, Control, Brand, Container, Ink, Clear }

/** 描边: 无, border-l2 (outlineVariant, dsh style-guide 6.4 / 6.5), stroke-1 (outline, layout.css 1868 开关关态)。 */
enum class LiuliEdge { None, Line, Strong }

/** 投影: 无, --ll-shadow, --ll-shadow-float (index.js 1037-1044, 强度 = shadow 0.6 x 0.4 / 0.47)。 */
enum class LiuliDepth { None, Card, Float }

/** 每类控件的配方; 值的出处在 liuli-engine.md 第 3 节。 */
object LiuliRecipes {
    // 承载层 (liuli.css 142-147): acrylic @ --ll-material-opacity 0.5 (暗色 liuli.css 59), blur(18px) saturate(1.6)
    val pane = LiuliRecipe(LiuliTint.Acrylic, 0.50f, 18f, 1.6f, shadow = LiuliDepth.Card)
    // 悬浮胶囊 (layout.css 24): min(0.92, 0.5 + 0.32)
    val pill = LiuliRecipe(LiuliTint.Acrylic, 0.82f, 18f, 1.6f, shadow = LiuliDepth.Card)
    // 弹层 (liuli.css 394-397): acrylic-high @ 0.94, blur(28px) saturate(1.8)
    val float = LiuliRecipe(LiuliTint.AcrylicHigh, 0.94f, 28f, 1.8f, shadow = LiuliDepth.Float)
    // 内嵌小卡 (dsh style-guide 6.2.2: acrylic 0.35-0.5 或整套 5.2 配方); 嵌在玻璃里时再实一档, 见 [nested]
    val card = LiuliRecipe(LiuliTint.Acrylic, 0.50f, 18f, 1.6f)
    // 输入框 / 搜索框 (style-guide 6.4): acrylic 0.45 + 1px border-l2
    val field = LiuliRecipe(LiuliTint.Acrylic, 0.45f, 18f, 1.6f, LiuliEdge.Line)
    // 工具 / 描边按钮 (style-guide 6.1.3): acrylic 0.45 + 1px border-l2
    val tool = LiuliRecipe(LiuliTint.Acrylic, 0.45f, edge = LiuliEdge.Line)
    // 开关关态 / 选择器 (settings-menu-material.ts 81-84): control-rgb 0.82 + 内描边 border-l2
    val control = LiuliRecipe(LiuliTint.Control, 0.82f, edge = LiuliEdge.Line)
    // 分段底板 (panel.css 581-611 .liuli-seg): onGlass 8%
    val track = LiuliRecipe(LiuliTint.Ink, 0.08f)
    // 实色件: 主按钮, 未读数, 开关开态 (style-guide 6.1.5, details.css .q-badge-num, layout.css 1875)
    val brand = LiuliRecipe(LiuliTint.Brand, 1f)
    // 选中: 分段选中项, 当前工作区 (panel.css .liuli-seg__item.is-active)
    val selected = LiuliRecipe(LiuliTint.Container, 1f)
    // 行与幽灵按钮: 不铺底, 字直接压在下层上 (liuli.css 215-221 .recent-contact-item)
    val row = LiuliRecipe(LiuliTint.Clear, 0f)
}

// style-guide 6.2.4: 子容器比父卡实一档 +0.15; 上限同 layout.css 24 的 0.92
private const val NESTED_LIFT = 0.15f
private const val ALPHA_CAP = 0.92f

/** 玻璃面嵌在另一层玻璃里: 不再自己取样, 叠色实一档 (style-guide 6.2.4, settings-menu-material.ts 95-98)。 */
fun LiuliRecipe.nested(): LiuliRecipe = if (blurPx > 0f) copy(alpha = max(alpha, min(ALPHA_CAP, alpha + NESTED_LIFT)), blurPx = 0f) else this

/** 一个控件在某处算出来的样子: 实际要铺的叠色, 合成后的估计底色, 三档字色, 描边色。 */
@Immutable
data class LiuliLook(
    val fill: Color,
    val estimate: Color,
    val ink: Color,
    val ink2: Color,
    val ink3: Color,
    val edge: Color?,
)

/** 引擎要用的一组派生色 (深色): 来自 [LiuliPalette], 没有壁纸取色时由默认令牌拼出。 */
@Immutable
data class LiuliInks(
    val acrylic: Color, val acrylicHigh: Color, val control: Color,
    val brand: Color, val onBrand: Color, val container: Color, val onContainer: Color,
    val onGlass: Color, val onGlass2: Color, val onGlass3: Color, val line: Color, val strong: Color,
)

/**
 * 壁纸取样场: 按 ContentScale.Crop 铺满根, 叠上压暗色 (integration.css 109 rgba(veil, dim)), 预缩到 96 像素以内,
 * 每个通道做积分图, 任意矩形的平均色 O(1)。
 */
class LiuliField(image: ImageBitmap, private val dim: Float, private val veil: Color) {
    private val iw = image.width.toFloat()
    private val ih = image.height.toFloat()
    private val w: Int
    private val h: Int
    private val sums: Array<IntArray>

    init {
        val k = FIELD_MAX / max(iw, ih)
        w = max(1, (iw * k).toInt()); h = max(1, (ih * k).toInt())
        val small = ImageBitmap(w, h)
        Canvas(small).drawImageRect(image, IntOffset.Zero, IntSize(image.width, image.height), IntOffset.Zero, IntSize(w, h), Paint().apply { filterQuality = FilterQuality.Medium })
        val px = IntArray(w * h)
        small.readPixels(px)
        sums = Array(3) { IntArray((w + 1) * (h + 1)) }
        for (y in 0 until h) for (x in 0 until w) {
            val p = px[y * w + x]
            val v = intArrayOf((p shr 16) and 0xFF, (p shr 8) and 0xFF, p and 0xFF)
            val i = (y + 1) * (w + 1) + x + 1
            for (c in 0..2) sums[c][i] = v[c] + sums[c][i - 1] + sums[c][i - w - 1] - sums[c][i - w - 2]
        }
    }

    /** 根坐标里 rect 身后的平均色 (已压暗); spread 是模糊的扩散半径 (像素)。 */
    fun average(rect: Rect, root: Size, spread: Float): Color {
        if (root.width <= 0f || root.height <= 0f) return veil
        val scale = max(root.width / iw, root.height / ih)
        val ox = (root.width - iw * scale) / 2
        val oy = (root.height - ih * scale) / 2
        val r = rect.inflate(spread)
        fun gx(x: Float) = ((x - ox) / scale * w / iw).toInt().coerceIn(0, w)
        fun gy(y: Float) = ((y - oy) / scale * h / ih).toInt().coerceIn(0, h)
        var x0 = gx(r.left); var x1 = gx(r.right); var y0 = gy(r.top); var y1 = gy(r.bottom)
        if (x1 <= x0) { x1 = min(w, x0 + 1); x0 = x1 - 1 }
        if (y1 <= y0) { y1 = min(h, y0 + 1); y0 = y1 - 1 }
        val n = ((x1 - x0) * (y1 - y0)).toFloat()
        fun ch(c: Int): Float {
            val s = sums[c]
            return (s[y1 * (w + 1) + x1] - s[y0 * (w + 1) + x1] - s[y1 * (w + 1) + x0] + s[y0 * (w + 1) + x0]) / n / 255f
        }
        return mixOver(veil, Color(ch(0), ch(1), ch(2)), dim)
    }
}

/** fg 以 a 盖在 bg 上 (index.js alphaComposite)。 */
fun mixOver(fg: Color, bg: Color, a: Float): Color = fg.copy(alpha = a.coerceIn(0f, 1f)).compositeOver(bg.copy(alpha = 1f))

/** CSS saturate(s) 的矩阵 (Filter Effects 1, feColorMatrix type=saturate)。 */
fun saturate(c: Color, s: Float): Color {
    val r = c.red; val g = c.green; val b = c.blue
    return Color(
        ((0.213f + 0.787f * s) * r + (0.715f - 0.715f * s) * g + (0.072f - 0.072f * s) * b).coerceIn(0f, 1f),
        ((0.213f - 0.213f * s) * r + (0.715f + 0.285f * s) * g + (0.072f - 0.072f * s) * b).coerceIn(0f, 1f),
        ((0.213f - 0.213f * s) * r + (0.715f - 0.715f * s) * g + (0.072f + 0.928f * s) * b).coerceIn(0f, 1f),
    )
}

private fun lin(v: Float) = if (v <= 0.04045f) v / 12.92f else ((v + 0.055f) / 1.055f).pow(2.4f)

/** 相对亮度 (index.js 1066-1069)。 */
fun luminance(c: Color): Float = 0.2126f * lin(c.red) + 0.7152f * lin(c.green) + 0.0722f * lin(c.blue)

/** WCAG 对比度 (index.js 1071-1074)。 */
fun contrast(a: Color, b: Color): Float {
    val x = luminance(a); val y = luminance(b)
    return (max(x, y) + 0.05f) / (min(x, y) + 0.05f)
}

/** 正文色 (index.js 1077-1081): 两个候选里对比度高的; 仍不到 4.5 换黑或白。 */
fun readableInk(bg: Color, glass: Color, solid: Color): Color {
    val best = if (contrast(glass, bg) > contrast(solid, bg)) glass else solid
    if (contrast(best, bg) >= LIULI_MIN_CONTRAST) return best
    return if (contrast(Color.Black, bg) > contrast(Color.White, bg)) Color.Black else Color.White
}

/** 辅助字 (index.js 1085-1093): 从 preferred 起逐步加重字色, 直到对比度够 4.5。 */
fun supportingInk(ink: Color, toward: Color, bg: Color, preferred: Float): Color {
    var w = preferred
    while (w <= 1.001f) {
        val k = min(w, 1f)
        val c = Color(ink.red * k + toward.red * (1 - k), ink.green * k + toward.green * (1 - k), ink.blue * k + toward.blue * (1 - k))
        if (contrast(c, bg) >= LIULI_MIN_CONTRAST) return c
        w += SUPPORT_STEP
    }
    return ink
}

/**
 * 算一个控件的样子。behind = 它身后的平均色 (壁纸或下层玻璃的合成色); sampled = 这件自己做 backdrop-filter (要先饱和)。
 * 叠色盖在身后之上得到估计底色, 再按对比度挑字色; 实色件的候选字色是 on-色 与玻璃字色 (index.js 1077 的两个候选)。
 */
fun liuliLook(recipe: LiuliRecipe, inks: LiuliInks, behind: Color, sampled: Boolean): LiuliLook {
    val under = if (sampled) saturate(behind, recipe.saturation) else behind
    val tint = when (recipe.tint) {
        LiuliTint.Acrylic -> inks.acrylic
        LiuliTint.AcrylicHigh -> inks.acrylicHigh
        LiuliTint.Control -> inks.control
        LiuliTint.Brand -> inks.brand
        LiuliTint.Container -> inks.container
        LiuliTint.Ink -> inks.onGlass
        LiuliTint.Clear -> Color.Transparent
    }
    val fill = if (recipe.tint == LiuliTint.Clear) Color.Transparent else tint.copy(alpha = recipe.alpha)
    val estimate = if (recipe.tint == LiuliTint.Clear) under else mixOver(tint, under, recipe.alpha)
    val solid = when (recipe.tint) {
        LiuliTint.Brand -> inks.onBrand
        LiuliTint.Container -> inks.onContainer
        else -> inks.onGlass
    }
    val ink = readableInk(estimate, inks.onGlass, solid)
    val toward = if (recipe.tint == LiuliTint.Clear) under else tint
    val edge = when (recipe.edge) {
        LiuliEdge.None -> null
        LiuliEdge.Line -> inks.line
        LiuliEdge.Strong -> inks.strong
    }
    // 字色没换时辅助字先用调色板的 on-glass-2 / -3 (index.js deriveVars), 够不上 4.5 再按 supportingInk 加重
    fun aux(own: Color, preferred: Float) = if (ink == inks.onGlass && contrast(own, estimate) >= LIULI_MIN_CONTRAST) own else supportingInk(ink, toward, estimate, preferred)
    return LiuliLook(fill, estimate, ink, aux(inks.onGlass2, SUPPORT_2), aux(inks.onGlass3, SUPPORT_3), edge)
}
