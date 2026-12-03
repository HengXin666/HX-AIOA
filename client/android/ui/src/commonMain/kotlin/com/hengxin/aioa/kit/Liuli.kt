// HX-UI: 材质 (琉璃 Liuli, #255 §4)。壁纸上一层磨砂亚克力: 半透明暗色 + 模糊 + 饱和 + 噪声, 一种材质按用途调 α 与模糊; 没有模糊 (API 31 以下, 没有取样源) 时退化成不透明亚克力色。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

// CSS blur(σ) 的参数是标准差; Skia 的模糊半径 r 换成 σ = 0.57735 r + 0.5, 反过来算出同样糊的半径
private const val SKIA_SIGMA_SCALE = 0.57735f
private const val SKIA_SIGMA_BIAS = 0.5f

/** CSS `blur(px)` 在 Haze / Skia 里对应的模糊半径。 */
fun cssBlur(px: Float): Dp = ((px - SKIA_SIGMA_BIAS) / SKIA_SIGMA_SCALE).dp

// 材质的唯一来源 (#281): 改琉璃只改这里。liuli.css 8-15 --ll-acrylic-alpha 0.5, --ll-material-blur blur(18px) saturate(1.6)
private const val ACRYLIC_ALPHA = 0.5f
private const val BLUR_PX = 18f
// 各档只在材质上加 α 或换模糊: 胶囊 +0.32 (layout.css 24), 对话框卡 0.9 (layout.css 1853), 搜索结果 0.92 + 28 (layout.css 873), 输入卡 / 抽屉 40 (layout.css 1308-1344)
private const val PILL_LIFT = 0.32f
private const val DIALOG_ALPHA = 0.9f
private const val SEARCH_ALPHA = 0.92f
private const val SEARCH_BLUR_PX = 28f
private const val HEAVY_BLUR_PX = 40f

/**
 * 一种材质, 几个用途 (档位), 值都取自 qqnt-liuli-theme main 的有效规则 (暗色, 默认设置):
 * Standard = 停靠卡与浮层 acrylic x 0.5 + blur(18px) saturate(1.6) (liuli.css 8-15, layout.css 770-838);
 * Pill = 顶部胶囊 min(0.92, 0.5 + 0.32) (layout.css 24); Heavy = 输入卡, 展开菜单, 抽屉, 通话条 blur(40px) (layout.css 1308-1344);
 * Dialog = 对话框卡 0.9 (layout.css 1853); Search = 搜索结果 0.92 + blur(28px) (layout.css 873)。
 * Kit 的玻璃件 (Card, ListGroup, Sheet, Dialog, 岛, 输入卡, 菜单) 都经 [liuli] / [liuliWash] 按档取材质, 不自己写 α 与模糊。
 */
enum class LiuliWeight(val alpha: Float, val blurPx: Float) {
    Standard(ACRYLIC_ALPHA, BLUR_PX),
    Pill(ACRYLIC_ALPHA + PILL_LIFT, BLUR_PX),
    Heavy(ACRYLIC_ALPHA, HEAVY_BLUR_PX),
    Dialog(DIALOG_ALPHA, BLUR_PX),
    Search(SEARCH_ALPHA, SEARCH_BLUR_PX),
}

/** 琉璃的色值: 暗色调兜底 (liuli.css 深色 --ll-acrylic 30,37,48), 无壁纸时的底, 没有取色时的主色与第三色 (#255 §4 示例)。 */
object Liuli {
    val base = Color(0xFF0B0B0B)
    val tint = Color(0xFF1E2530)
    // HxButton 次要键的描边; 玻璃本身不描边 (layout.css 27 --ll-card-border: none)
    val edge = Color.White.copy(alpha = 0.12f)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
    // liuli.css --ll-noise: feFuncA slope 0.045
    const val NOISE = 0.045f
    // --ll-material-blur 的 saturate(1.6)
    const val SATURATION = 1.6f
    // 圆角: liuli.css --ll-radius 14 / --ll-radius-sm 10 / --ll-radius-xs 7; 会话行 12 (layout.css .recent-contact-item); 菜单项 8 (layout.css .q-context-menu-item)
    val radius = 14.dp
    val radiusSm = 10.dp
    val radiusXs = 7.dp
    val radiusRow = 12.dp
    val radiusItem = 8.dp
    // 状态底: hover / 按下 brand 8% (会话行, 分组头), 菜单项 14% (layout.css 1029)
    const val HOVER_ALPHA = 0.08f
    const val MENU_HOVER_ALPHA = 0.14f
    // MetaRow 的按下块 (存量页面), 琉璃首页不用它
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
    fun opaque(weight: LiuliWeight, tint: Color = Liuli.tint): Color = tint.copy(alpha = weight.alpha).compositeOver(base)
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
    val brand = if (glow) Modifier.dropShadow(shape, Shadow(Liuli.GLOW_RADIUS, Aioa.colors.accent.copy(alpha = Liuli.GLOW_ALPHA))) else Modifier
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
        val style = remember(weight, tint) {
            HazeBlurStyle {
                blurRadius(cssBlur(weight.blurPx))
                noiseFactor(Liuli.NOISE)
                backgroundColor(Liuli.base)
                colorEffects(listOf(HazeColorEffect.colorFilter(saturation(Liuli.SATURATION)), HazeColorEffect.tint(tint.copy(alpha = weight.alpha))))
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
fun Modifier.liuliSolid(shape: Shape, weight: LiuliWeight = LiuliWeight.Standard): Modifier =
    clip(shape).background(Liuli.opaque(weight, Aioa.colors.acrylic))
