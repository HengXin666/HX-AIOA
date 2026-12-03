// HX-UI: 材质 / 液态玻璃。Haze Glass: 折射 + 景深模糊 + 菲涅尔提亮 + 镜面高光 + 亮边, 连续曲率圆角。
package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeInput
import dev.chrisbanes.haze.HazeState
import dev.chrisbanes.haze.glass.ContinuousRoundedCornerShape
import dev.chrisbanes.haze.glass.GlassStyle
import dev.chrisbanes.haze.glass.hazeGlass
import dev.chrisbanes.haze.hazeSource
import dev.chrisbanes.haze.rememberHazeState

/** 玻璃厚度: Clear 用于浮在图像/强色上的按钮, Regular 是标签栏和浮层默认, Thick 给大面积底 (弹层, 侧栏)。 */
enum class GlassWeight { Clear, Regular, Thick }

/** 胶囊/圆: 圆角取足够大, 由形状自身按短边收束。 */
val CAPSULE: Dp = 999.dp

private const val THICK_WASH = 0.45f
private const val TINT_ALPHA = 0.78f

/** 一屏一个: 被玻璃 "看见" 的内容挂 [glassBackdrop], 玻璃件挂 [glass]。 */
@Composable
fun rememberGlassState(): HazeState = rememberHazeState()

/**
 * 被玻璃 "看见" 的内容。zIndex: 同一个源上可以登记几层, 不在任何源里的玻璃件 (浮在上面的岛) 看得见所有层,
 * 某一层里面的玻璃件只看得见比它低的层 (Haze 的 Behind 选法)。壁纸是 0, 叠在壁纸上的内容用 [CONTENT_LAYER]。
 */
fun Modifier.glassBackdrop(state: HazeState, zIndex: Float = 0f): Modifier = hazeSource(state, zIndex)

/** 叠在壁纸上的整页内容在壁纸取样源上的层: 岛透过它看到壁纸 + 内容 (CSS backdrop-filter), 内容里的玻璃件仍只取样壁纸。 */
const val CONTENT_LAYER = 1f

/**
 * 玻璃件。radius 为连续曲率圆角半径 (胶囊传 [CAPSULE])。
 * tint 给强调色时即 "着色玻璃", 一屏最多一个 (主操作)。
 */
@Composable
fun Modifier.glass(state: HazeState, radius: Dp, weight: GlassWeight = GlassWeight.Regular, tint: Color? = null): Modifier {
    val dark = Aioa.tokens.dark
    val style = remember(radius, weight, tint, dark) {
        val base = if (weight == GlassWeight.Clear) GlassStyle.clear else GlassStyle.regular
        base.then {
            shape(ContinuousRoundedCornerShape(radius))
            // 外观跟 App 主题走, 不跟系统: 暗色取 iOS 深色玻璃的参数
            if (dark && weight != GlassWeight.Clear) {
                specularIntensity(0.38f); edgeShadow(Color.Black.copy(alpha = 0.32f)); ambientResponse(0.08f)
                contrast(-0.31f); whitePoint(-0.23f); chromaMultiplier(1.25f)
                edgeOutline(Color.Black.copy(alpha = 0.6f), 0.7.dp, topAndBottomStrength = 0.1f); rimHighlight(0.25f, 1.dp, 0f)
            }
            if (weight == GlassWeight.Thick) backgroundColor((if (dark) Color(0xFF1C1C1E) else Color(0xFFF2F2F7)).copy(alpha = THICK_WASH))
        }
    }
    val glass = hazeGlass(input = HazeInput.Sources(state), style = style)
    if (tint == null) return glass
    // 着色玻璃: 材质之上铺一层强调色, 高光和亮边仍透出来
    val shape = ContinuousRoundedCornerShape(radius)
    return glass.drawBehind { drawOutline(shape.createOutline(size, layoutDirection, this), tint.copy(alpha = TINT_ALPHA)) }
}
