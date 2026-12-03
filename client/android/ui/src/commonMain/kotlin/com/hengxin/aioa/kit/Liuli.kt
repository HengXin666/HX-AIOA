// HX-UI: 材质 (琉璃 Liuli, #255 §4)。壁纸上一层磨砂亚克力: 半透明暗色 + 模糊 + 饱和 + 噪声, 三档; 没有模糊 (API 31 以下, 没有取样源) 时退化成不透明亚克力色。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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

/**
 * 三档, 值都取自 qqnt-liuli-theme 深色:
 * Standard = assets/liuli.css --ll-material-opacity 0.5 + blur(18px) saturate(1.6) (列表底, 卡, 搜索框);
 * Pill = assets/layout.css --ll-pill-opacity min(0.92, 0.5 + 0.32) (浮在内容上的胶囊: 三个岛);
 * Strong = assets/liuli.css §7 弹层 acrylic-high @ 0.94 + blur(28px) saturate(1.8) (菜单, 对话框, 岛弹层)。
 */
enum class LiuliWeight(val alpha: Float, val blurPx: Float, val saturation: Float) {
    Standard(0.50f, 18f, 1.6f),
    Pill(0.82f, 18f, 1.6f),
    Strong(0.94f, 28f, 1.8f),
}

/** 琉璃的色值: 暗色调 (liuli.css 深色 --ll-acrylic 30,37,48 / -high 63,74,92), 无壁纸时的底, 玻璃边, 以及没有取色时的主色与第三色 (#255 §4 示例)。 */
object Liuli {
    val base = Color(0xFF0B0B0B)
    val tint = Color(0xFF1E2530)
    val tintHigh = Color(0xFF3F4A5C)
    val edge = Color.White.copy(alpha = 0.12f)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
    // liuli.css --ll-noise: feFuncA slope 0.045
    const val NOISE = 0.045f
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
    // 阴影: liuli.css 深色 --ll-shadow 0 2 10 @.45, --ll-shadow-float 0 10 32 @.55; layout.css --ll-glow-brand 0 0 10 brand @.15
    val shadow = Shadow(10.dp, Color.Black.copy(alpha = 0.45f), offset = DpOffset(0.dp, 2.dp))
    val shadowFloat = Shadow(32.dp, Color.Black.copy(alpha = 0.55f), offset = DpOffset(0.dp, 10.dp))
    val GLOW_RADIUS = 10.dp
    const val GLOW_ALPHA = 0.15f

    /** 不透明的亚克力色 (退化用): 暗色调按这一档的透明度叠在底上; 强档直接不透明, 保证不透字。 */
    fun opaque(weight: LiuliWeight, tint: Color = Liuli.tint): Color = tint.copy(alpha = if (weight == LiuliWeight.Strong) 1f else weight.alpha).compositeOver(base)
}

/** 系统 "减少动画" (安卓开发者选项动画缩放为 0): 动效直接落到终态 (motion.css prefers-reduced-motion)。App 根上提供。 */
val LocalReduceMotion = staticCompositionLocalOf { false }

/** 当前在琉璃首页 / 岛弹层里: 按钮与卡换成琉璃的画法 (dsh style-guide 6.1 / 6.2.2)。 */
val LocalLiuli = staticCompositionLocalOf { false }

private fun saturation(s: Float): ColorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(s) })

/** 这一档用哪种暗色调: 弹层取高一档 (acrylic-high)。 */
@Composable
private fun tintOf(weight: LiuliWeight): Color = if (weight == LiuliWeight.Strong) Aioa.colors.acrylicHigh else Aioa.colors.acrylic

/** 琉璃投影 (layout.css --ll-card-shadow / --ll-float-shadow): 主色微光 + 黑投影, 画在件外, 要放在 clip 之前。 */
@Composable
fun Modifier.liuliShadow(shape: Shape, float: Boolean = false): Modifier {
    val glow = Shadow(Liuli.GLOW_RADIUS, Aioa.colors.accent.copy(alpha = Liuli.GLOW_ALPHA))
    return dropShadow(shape, glow).dropShadow(shape, if (float) Liuli.shadowFloat else Liuli.shadow)
}

/**
 * 琉璃表面: 裁成 shape, 有取样源时模糊下面的内容, 没有时铺不透明亚克力色; 边缘一圈 1px 白 12%。
 * 只在玻璃件的边上描边, 不要拿它做分隔。
 */
@Composable
fun Modifier.liuli(shape: Shape, weight: LiuliWeight = LiuliWeight.Standard, backdrop: HazeState? = LocalBackdrop.current): Modifier {
    val clipped = clip(shape)
    val tint = tintOf(weight)
    val filled = if (backdrop == null) {
        clipped.background(Liuli.opaque(weight, tint))
    } else {
        val style = remember(weight, tint) {
            HazeBlurStyle {
                blurRadius(cssBlur(weight.blurPx))
                noiseFactor(Liuli.NOISE)
                backgroundColor(Liuli.base)
                colorEffects(listOf(HazeColorEffect.colorFilter(saturation(weight.saturation)), HazeColorEffect.tint(tint.copy(alpha = weight.alpha))))
                fallbackColorEffect(HazeColorEffect.tint(Liuli.opaque(weight, tint)))
            }
        }
        clipped.hazeBlur(HazeInput.Sources(backdrop), style)
    }
    return filled.border(Dp.Hairline, Liuli.edge, shape)
}
