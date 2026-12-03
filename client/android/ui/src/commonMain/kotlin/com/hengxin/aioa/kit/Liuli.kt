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

/** 两档: Standard 给列表底, 卡, dock; Strong 给弹层与菜单, 后面的字不许透出来。 */
enum class LiuliWeight(val alpha: Float, val blur: Dp) {
    Standard(0.50f, 18.dp),
    Strong(0.78f, 28.dp),
}

/** 琉璃的色值: 暗色调, 无壁纸时的底, 玻璃边, 以及没有系统取色时的主色与第三色 (#255 §4 示例)。 */
object Liuli {
    val base = Color(0xFF0B0B0B)
    val tint = Color(0xFF1E2530)
    val edge = Color.White.copy(alpha = 0.12f)
    val primary = Color(0xFF5ED3C3)
    val tertiary = Color(0xFFF2B866)
    const val SATURATION = 1.6f
    const val NOISE = 0.12f
    // 按下 / 选中的主色块透明度: 盖在暗底上仍能放白字
    const val PRESS_ALPHA = 0.55f

    /** 不透明的亚克力色 (退化用): 暗色调按这一档的透明度叠在底上; 强档直接不透明, 保证不透字。 */
    fun opaque(weight: LiuliWeight): Color = tint.copy(alpha = if (weight == LiuliWeight.Strong) 1f else weight.alpha).compositeOver(base)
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
    val filled = if (backdrop == null) {
        clipped.background(Liuli.opaque(weight))
    } else {
        val style = remember(weight) {
            HazeBlurStyle {
                blurRadius(weight.blur)
                noiseFactor(Liuli.NOISE)
                backgroundColor(Liuli.base)
                colorEffects(listOf(HazeColorEffect.colorFilter(saturation(Liuli.SATURATION)), HazeColorEffect.tint(Liuli.tint.copy(alpha = weight.alpha))))
                fallbackColorEffect(HazeColorEffect.tint(Liuli.opaque(weight)))
            }
        }
        clipped.hazeBlur(HazeInput.Sources(backdrop), style)
    }
    return filled.border(Dp.Hairline, Liuli.edge, shape)
}
