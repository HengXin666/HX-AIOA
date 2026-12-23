// HX-UI: 材质 (琉璃 Liuli, #255 §4)。壁纸上一层磨砂亚克力: 半透明暗色 + 模糊 + 饱和 + 噪声, 一种材质按用途调 α 与模糊; 没有模糊 (API 31 以下, 没有取样源) 时退化成不透明亚克力色。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur
import kotlin.math.max

// CSS blur(σ) 的参数是标准差; Skia 的模糊半径 r 换成 σ = 0.57735 r + 0.5, 反过来算出同样糊的半径
private const val SKIA_SIGMA_SCALE = 0.57735f
private const val SKIA_SIGMA_BIAS = 0.5f

/** CSS `blur(px)` 在 Haze / Skia 里对应的模糊半径。 */
fun cssBlur(px: Float): Dp = ((px - SKIA_SIGMA_BIAS) / SKIA_SIGMA_SCALE).dp

// 材质的唯一来源 (#281): 改琉璃只改这里。主题 liuli.css 8-15 是 --ll-acrylic-alpha 0.5, blur(18px) saturate(1.6);
// 用户 2026-12-04 要更通透 ("感觉可以再透一点"), 底降到 0.34, 饱和提到 1.8 让透出的壁纸不发灰 (偏离见 docs/design/ui-spec/liuli.md)。
// 亮壁纸上字不够清楚时由 [liuliFloor] 按壁纸抬 α, 不靠调高这里。
private const val ACRYLIC_ALPHA = 0.34f
private const val BLUR_PX = 18f
// 各档只在底上加 α 或换模糊, 相对关系照主题: 胶囊抬一档 (主题 +0.32, layout.css 24), 对话框卡与搜索结果更实 (主题 0.9 / 0.92 + 28, layout.css 1853 / 873), 输入卡 / 抽屉 40 (layout.css 1308-1344)
private const val PILL_LIFT = 0.16f
private const val DIALOG_ALPHA = 0.74f
private const val SEARCH_ALPHA = 0.78f
private const val SEARCH_BLUR_PX = 28f
private const val HEAVY_BLUR_PX = 40f

/**
 * 一种材质, 几个用途 (档位), 用途与模糊照 qqnt-liuli-theme main 的有效规则 (暗色), α 按用户要的更通透整体降低:
 * Standard = 停靠卡与浮层 acrylic x 0.34 + blur(18px) saturate(1.8) (主题 0.5 / 1.6, liuli.css 8-15, layout.css 770-838);
 * Pill = 顶部胶囊与岛 0.34 + 0.16 (主题 0.5 + 0.32, layout.css 24); Heavy = 输入卡, 展开菜单, 抽屉, 通话条 blur(40px) (layout.css 1308-1344);
 * Dialog = 对话框卡 0.74 (主题 0.9, layout.css 1853); Search = 搜索结果 0.78 + blur(28px) (主题 0.92, layout.css 873)。
 * 有模糊时实际 α 不低于 [liuliFloor]: 亮壁纸上自动加厚到玻璃字 4.5:1。
 * Kit 的玻璃件 (Card, ListGroup, Sheet, Dialog, 岛, 输入卡, 菜单) 都经 [liuli] / [liuliWash] 按档取材质, 不自己写 α 与模糊。
 */
enum class LiuliWeight(val alpha: Float, val blurPx: Float) {
    Standard(ACRYLIC_ALPHA, BLUR_PX),
    Pill(ACRYLIC_ALPHA + PILL_LIFT, BLUR_PX),
    Heavy(ACRYLIC_ALPHA, HEAVY_BLUR_PX),
    Dialog(DIALOG_ALPHA, BLUR_PX),
    Search(SEARCH_ALPHA, SEARCH_BLUR_PX),
}

/** 琉璃的常量; 色值 (底, 暗色调, 默认主色与第三色) 在 design/theme.json 的 LiuliColor。 */
object Liuli {
    // HxButton 次要键的描边; 玻璃本身不描边 (layout.css 27 --ll-card-border: none)
    val edge = Color.White.copy(alpha = 0.12f)
    // liuli.css --ll-noise: feFuncA slope 0.045
    const val NOISE = 0.045f
    // --ll-material-blur 的饱和: 主题 1.6, 底变薄后提到 1.8
    const val SATURATION = 1.8f
    // 玻璃上主字 (onGlass) 对最亮一块底的对比度下限 (WCAG AA 正文)
    const val TEXT_CONTRAST = 4.5f
    // 圆角: liuli.css --ll-radius 14 / --ll-radius-sm 10 / --ll-radius-xs 7; 会话行 12 (layout.css .recent-contact-item); 菜单项 8 (layout.css .q-context-menu-item)
    val radius = 14.dp
    val radiusSm = 10.dp
    val radiusXs = 7.dp
    val radiusRow = 12.dp
    val radiusItem = 8.dp
    // 状态底: hover / 按下 brand 8% (会话行, 分组头), 菜单项 14% (layout.css 1029)
    const val HOVER_ALPHA = 0.08f
    const val MENU_HOVER_ALPHA = 0.14f
    // 选中行的主色淡底 (切换弹层当前项目): 比按下深一档, 不用实底
    const val SELECTED_ALPHA = 0.16f
    // KitRow 的按下块 (存量页面), 琉璃首页不用它
    const val PRESS_ALPHA = 0.55f
    // index.js 1029-1045 暗色默认: --ll-shadow 0 2 10 黑 0.6 x 0.4, --ll-shadow-float 0 8 28 黑 0.6 x 0.47; layout.css 29 --ll-glow-brand 0 0 10 brand 0.15
    val shadow = Shadow(10.dp, Color.Black.copy(alpha = 0.24f), offset = DpOffset(0.dp, 2.dp))
    val shadowFloat = Shadow(28.dp, Color.Black.copy(alpha = 0.28f), offset = DpOffset(0.dp, 8.dp))
    val GLOW_RADIUS = 10.dp
    const val GLOW_ALPHA = 0.15f
    // 遮罩: 弹层 0.32 (layout.css 993), 对话框 0.36 (layout.css 1850)
    const val SCRIM = 0.32f
    const val DIALOG_SCRIM = 0.36f
    // 不模糊的薄涂 (acrylic x α): 工具 / 描边按钮 45% (dsh style-guide 6.1.3), 置顶组底板 28% (pin-groups.css)
    const val TOOL_WASH = 0.45f
    const val PIN_WASH = 0.28f
    // 着色玻璃 (主操作) 在材质上铺强调色的 α
    const val TINTED = 0.78f
    // 有壁纸时令牌里的实色面改半透明, 让底透出来 (popover 保持不透明, 菜单与对话框可读)
    const val WALL_SURFACE = 0.55f
    const val WALL_SURFACE_ALT = 0.6f
    const val WALL_SIDEBAR = 0.35f

    /** 不透明的亚克力色 (退化用): 暗色调按这一档的透明度叠在底上。 */
    fun opaque(weight: LiuliWeight, tint: Color = LiuliColor.tint, base: Color = LiuliColor.base): Color = tint.copy(alpha = weight.alpha).compositeOver(base)
}

/** 系统 "减少动画" (安卓开发者选项动画缩放为 0): 动效直接落到终态 (motion.css prefers-reduced-motion)。App 根上提供。 */
val LocalReduceMotion = staticCompositionLocalOf { false }

/** 当前在琉璃首页 / 岛弹层里: 按钮与卡换成琉璃的画法 (dsh style-guide 6.1 / 6.2.2)。 */
val LocalLiuli = staticCompositionLocalOf { false }

private fun saturation(s: Float): ColorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(s) })

/**
 * 琉璃投影, 画在件外, 要放在 clip 之前: 停靠卡 = 主色微光 + --ll-shadow (layout.css 30), float 为浮层 = 微光 + --ll-shadow-float (layout.css 779);
 * glow = false 只要 --ll-shadow (顶部胶囊, layout.css 220-235)。
 */
@Composable
fun Modifier.liuliShadow(shape: Shape, float: Boolean = false, glow: Boolean = true): Modifier {
    val a = Aioa.colors.glow
    val brand = if (glow && a > 0f) Modifier.dropShadow(shape, Shadow(Liuli.GLOW_RADIUS, Aioa.colors.accent.copy(alpha = a))) else Modifier
    return then(brand).dropShadow(shape, if (float) Liuli.shadowFloat else Liuli.shadow)
}

/** 在弹层 (对话框, 抽屉, 菜单) 的内容里: 弹层已经是玻璃, 里面的玻璃件 (Field 等) 不叠第二层, 退成 [liuliWash] 薄涂 (liuli.css 169-185)。 */
internal val LocalInOverlay = staticCompositionLocalOf { false }

/** 琉璃表面: 裁成 shape, 有取样源时模糊下面的内容; 在弹层里是薄涂 [liuliWash]; 都没有时铺不透明亚克力色; 不描边。 */
@Composable
fun Modifier.liuli(shape: Shape, weight: LiuliWeight = LiuliWeight.Standard, backdrop: HazeState? = LocalBackdrop.current): Modifier {
    if (backdrop == null && LocalInOverlay.current) return liuliWash(shape, weight)
    val clipped = clip(shape)
    val tint = Aioa.colors.acrylic
    return if (backdrop == null) {
        liuliSolid(shape, weight)
    } else {
        val alpha = max(weight.alpha, liuliFloor(LocalWallpaper.current, Aioa.colors.background, tint, Aioa.colors.text))
        val style = remember(weight, tint, alpha) {
            HazeBlurStyle {
                blurRadius(cssBlur(weight.blurPx))
                noiseFactor(Liuli.NOISE)
                backgroundColor(LiuliColor.base)
                colorEffects(listOf(HazeColorEffect.colorFilter(saturation(Liuli.SATURATION)), HazeColorEffect.tint(tint.copy(alpha = alpha))))
                fallbackColorEffect(HazeColorEffect.tint(Liuli.opaque(weight, tint)))
            }
        }
        clipped.hazeBlur(HazeInput.Sources(backdrop), style)
    }
}

/**
 * 不模糊的琉璃薄涂: 裁成 shape, 铺 acrylic x 档位 α。用在已经在玻璃上的内嵌件 (琉璃首页与岛弹层里的卡, 分组),
 * 弹层是另一个窗口, 取不到主窗口的模糊源 (dsh style-guide 6.2.2: 圆角 10, acrylic 50%)。
 */
@Composable
fun Modifier.liuliWash(shape: Shape, weight: LiuliWeight = LiuliWeight.Standard): Modifier =
    clip(shape).background(Aioa.colors.acrylic.copy(alpha = weight.alpha))

/** 不透明的琉璃 (没有取样源时的退化): 裁成 shape, 铺这一档的不透明亚克力色。弹层窗口自己的面板在没有壁纸时也用它。 */
@Composable
fun Modifier.liuliSolid(shape: Shape, weight: LiuliWeight = LiuliWeight.Standard): Modifier {
    val c = Aioa.colors
    // HX-UI-KT: 叠在自己的底上并描发丝边; 默认主题底同 LiuliColor.base, 发丝边透明, 画法不变
    val solid = clip(shape).background(Liuli.opaque(weight, c.acrylic, c.background))
    return if (c.hairline.alpha > 0f) solid.border(Dp.Hairline, c.hairline, shape) else solid
}

private const val FLOOR_SAMPLE = 32
private const val FLOOR_STEP = 0.01f
private const val FLOOR_CACHE = 8
private val floorCache = HashMap<List<Any>, Float>()
private val backsCache = HashMap<List<Any>, List<Color>>()

// 壁纸缩到 32x32 当模糊后的底, 照 [WallpaperHost] 压暗, 照材质饱和; 按壁纸缓存
private fun wallBacks(wall: Wallpaper, base: Color): List<Color> {
    if (backsCache.size > FLOOR_CACHE) backsCache.clear()
    return backsCache.getOrPut(listOf(wall.image, wall.dim, base)) {
        val small = ImageBitmap(FLOOR_SAMPLE, FLOOR_SAMPLE)
        Canvas(small).drawImageRect(wall.image, IntOffset.Zero, IntSize(wall.image.width, wall.image.height), IntOffset.Zero, IntSize(FLOOR_SAMPLE, FLOOR_SAMPLE), Paint().apply { filterQuality = FilterQuality.Low })
        val px = IntArray(FLOOR_SAMPLE * FLOOR_SAMPLE).also { small.readPixels(it) }
        px.map { saturated(base.copy(alpha = wall.dim).compositeOver(Color(it)), Liuli.SATURATION) }
    }
}

/**
 * 这张壁纸上玻璃至少要多实, 主字才有 [Liuli.TEXT_CONTRAST]: 在 [wallBacks] 的每一格上找让对比度够的最小 α。
 * 暗壁纸上一般是 0 (用档位自己的 α), 亮壁纸上抬高。按壁纸与配色缓存。
 */
fun liuliFloor(wall: Wallpaper?, base: Color, acrylic: Color, text: Color): Float {
    if (wall == null) return 0f
    // 换壁纸时配色过渡 500ms, 每帧一个键; 只留最近几个
    if (floorCache.size > FLOOR_CACHE) floorCache.clear()
    return floorCache.getOrPut(listOf(wall.image, wall.dim, base, acrylic, text)) {
        val backs = wallBacks(wall, base)
        var a = 0f
        while (a < 1f && backs.any { contrastOf(text, acrylic.copy(alpha = a).compositeOver(it)) < Liuli.TEXT_CONTRAST }) a += FLOOR_STEP
        a.coerceAtMost(1f)
    }
}

// 图表墨色 (#316, 单一来源): 不在琉璃里沿用旧值; 琉璃下网格, 暗填充, 空轨更实, 否则在玻璃上发灰
private const val CHART_GRID = 0.10f
private const val CHART_DIM = 0.38f
private const val CHART_TRACK = 0.10f
private const val GLASS_GRID = 0.22f
private const val GLASS_DIM = 0.6f
private const val GLASS_TRACK = 0.16f
// 取最亮的几块玻璃当对比度的底 (浅色图形最不利的底)
private const val GLASS_SAMPLES = 4
// 读数是字, 亮壁纸上允许往白混得更多才够 4.5:1 (色相仍在)
private const val TEXT_MIX = 0.85f
// 浅色主题往黑补的上限: 再多就从彩色变成灰黑
private const val LIGHT_MIX = 0.3f

/**
 * 图表在当前底上的墨色: grid 网格与坐标线, track 空格 / 空轨, dim 非当前柱与次要段的 α;
 * 在琉璃里 [fix] 把图形色对最亮的玻璃取样补到 [CHART_MIN_CONTRAST], [text] 把读数色补到 [Liuli.TEXT_CONTRAST]。
 */
@Immutable
class ChartInk(val grid: Color, val track: Color, val dim: Float, private val glass: List<Color>, private val dark: Boolean = true) {
    // dark: 深色主题的玻璃往白补; 浅色主题往黑补且只补一点 (留住色相), 一律往白补会把浅色玻璃上的线越补越淡
    fun fix(c: Color): Color = if (glass.isEmpty()) c else if (dark) ensureContrast(c, glass, dark = true) else ensureContrast(c, glass, dark = false, maxMix = LIGHT_MIX)
    fun muted(c: Color): Color = fix(c).copy(alpha = dim)
    fun text(c: Color): Color = if (glass.isEmpty()) c else ensureContrast(c, glass, dark = dark, min = Liuli.TEXT_CONTRAST, maxMix = if (dark) TEXT_MIX else LIGHT_MIX)
}

/** 当前底上的图表墨色 (LocalLiuli 下按壁纸与玻璃算)。Kit 的图表都从这里取, 不自己写网格与压暗的 α。 */
@Composable
fun chartInk(): ChartInk {
    val c = Aioa.colors
    val on = LocalLiuli.current
    val wall = LocalWallpaper.current
    val dark = Aioa.tokens.dark
    return remember(on, wall, c.text, c.acrylic, c.background, dark) {
        if (!on) ChartInk(c.text.copy(alpha = CHART_GRID), c.text.copy(alpha = CHART_TRACK), CHART_DIM, emptyList())
        else ChartInk(c.text.copy(alpha = GLASS_GRID), c.text.copy(alpha = GLASS_TRACK), GLASS_DIM, liuliGlass(wall, c.background, c.acrylic, c.text), dark)
    }
}

/** 玻璃取样 (最亮的几块): 有壁纸时是模糊后的壁纸叠这张壁纸上标准档的实际 α ([liuliFloor] 抬过的), 没有时是不透明亚克力。 */
fun liuliGlass(wall: Wallpaper?, base: Color, acrylic: Color, text: Color): List<Color> {
    if (wall == null) return listOf(Liuli.opaque(LiuliWeight.Standard, acrylic))
    val a = max(LiuliWeight.Standard.alpha, liuliFloor(wall, base, acrylic, text))
    return wallBacks(wall, base).sortedByDescending { it.luminance() }.take(GLASS_SAMPLES).map { acrylic.copy(alpha = a).compositeOver(it) }
}

// ColorMatrix.setToSaturation 对一个颜色的效果
private fun saturated(c: Color, s: Float): Color {
    val (r, g, b) = Triple(c.red, c.green, c.blue)
    fun ch(v: Float) = v.coerceIn(0f, 1f)
    return Color(
        ch((LUM_R + (1 - LUM_R) * s) * r + LUM_G * (1 - s) * g + LUM_B * (1 - s) * b),
        ch(LUM_R * (1 - s) * r + (LUM_G + (1 - LUM_G) * s) * g + LUM_B * (1 - s) * b),
        ch(LUM_R * (1 - s) * r + LUM_G * (1 - s) * g + (LUM_B + (1 - LUM_B) * s) * b),
    )
}

private const val LUM_R = 0.213f
private const val LUM_G = 0.715f
private const val LUM_B = 0.072f
