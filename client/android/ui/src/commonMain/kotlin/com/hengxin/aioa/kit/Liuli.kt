// HX-UI: 材质 (琉璃 Liuli, #255 §4)。壁纸上一层磨砂亚克力: 半透明暗色 + 模糊 + 饱和 + 噪声, 两档; 没有模糊 (API 31 以下, 没有取样源) 时退化成不透明亚克力色。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.blur.HazeBlurStyle
import dev.chrisbanes.haze.blur.HazeColorEffect
import dev.chrisbanes.haze.blur.hazeBlur

/**
 * 两档: Standard 给列表底, 卡, dock; Strong 给弹层与菜单, 后面的字不许透出来。
 * Standard = qqnt-liuli-theme assets/liuli.css 深色 --ll-material-opacity 0.5 + blur(18px);
 * Strong 的模糊是标准 x4 (dsh-liuli-ui-enhance liuli-runtime.ts "滑条值 x4"), 透明度取菜单面板的 0.92 (dsh 样式规范 6.5)。
 */
enum class LiuliWeight(val alpha: Float, val blur: Dp) {
    Standard(0.50f, 18.dp),
    Strong(0.92f, 72.dp),
}

/** 琉璃的色值: 暗色调 (liuli.css 深色 --ll-acrylic 30,37,48), 无壁纸时的底, 玻璃边, 以及没有取色时的主色与第三色 (#255 §4 示例)。 */
object Liuli {
    val base = Color(0xFF0B0B0B)
    val tint = Color(0xFF1E2530)
    val edge = Color.White.copy(alpha = 0.12f)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
    const val SATURATION = 1.6f
    // liuli.css --ll-noise: feFuncA slope 0.045
    const val NOISE = 0.045f
    // 圆角: liuli.css --ll-radius 14 / --ll-radius-sm 10 / --ll-radius-xs 7; 会话选中块 12 (lists.css)
    val radius = 14.dp
    val radiusSm = 10.dp
    val radiusXs = 7.dp
    val radiusRow = 12.dp
    // 按下 / 选中的主色块透明度: 盖在暗底上仍能放白字
    const val PRESS_ALPHA = 0.55f

    /** 不透明的亚克力色 (退化用): 暗色调按这一档的透明度叠在底上; 强档直接不透明, 保证不透字。 */
    fun opaque(weight: LiuliWeight, tint: Color = Liuli.tint): Color = tint.copy(alpha = if (weight == LiuliWeight.Strong) 1f else weight.alpha).compositeOver(base)
}

/** 系统 "减少动画" (安卓开发者选项动画缩放为 0): 关掉位移与缩放, 只留淡入淡出。App 根上提供。 */
val LocalReduceMotion = staticCompositionLocalOf { false }

private fun saturation(s: Float): ColorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(s) })

/**
 * 琉璃表面: 裁成 shape, 有取样源时模糊下面的内容, 没有时铺不透明亚克力色; 边缘一圈 1px 白 12%。
 * 只在玻璃件的边上描边, 不要拿它做分隔。
 */
@Composable
fun Modifier.liuli(shape: Shape, weight: LiuliWeight = LiuliWeight.Standard, backdrop: HazeState? = LocalBackdrop.current): Modifier {
    val clipped = clip(shape)
    val tint = Aioa.colors.acrylic
    val filled = if (backdrop == null) {
        clipped.background(Liuli.opaque(weight, tint))
    } else {
        val style = remember(weight, tint) {
            HazeBlurStyle {
                blurRadius(weight.blur)
                noiseFactor(Liuli.NOISE)
                backgroundColor(Liuli.base)
                colorEffects(listOf(HazeColorEffect.colorFilter(saturation(Liuli.SATURATION)), HazeColorEffect.tint(tint.copy(alpha = weight.alpha))))
                fallbackColorEffect(HazeColorEffect.tint(Liuli.opaque(weight, tint)))
            }
        }
        clipped.hazeBlur(HazeInput.Sources(backdrop), style)
    }
    return filled.border(Dp.Hairline, Liuli.edge, shape)
}
