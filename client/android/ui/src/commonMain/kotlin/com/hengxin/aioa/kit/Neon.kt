// HX-UI: 无对应件。深色图表的荧光画法 (参考 Hyper Charts): 同色多层宽描边叠出光晕, 芯线提亮, 不用模糊与离屏位图。
package com.hengxin.aioa.kit

import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp

/** 荧光参数: 光晕是 (线宽倍数, 透明度) 由外到内; 芯线向白混合, 像灯管中心最亮。 */
object Neon {
    val HALO = listOf(8f to .04f, 4.5f to .08f, 2.4f to .18f)
    // 环本身就粗, 光晕按倍数会糊成一团, 只留两层窄的
    val ARC_HALO = listOf(2.4f to .06f, 1.6f to .14f)
    const val CORE_LIFT = .45f
    const val CORE_WIDTH = .45f
    const val FILL_TOP = .30f
    const val FILL_MID = .06f
    const val BAR_TOP = .95f
    const val BAR_BOTTOM = .12f
    const val BAR_GLOW = .10f
    const val DOT_HALO = .14f
    const val DOT_RING = .30f
    const val DOT_CORE = .5f
}

private fun line(w: Float) = Stroke(w, cap = StrokeCap.Round, join = StrokeJoin.Round)

/** 荧光线: 三层同色光晕 + 本色线 + 提亮的芯线。 */
fun DrawScope.neonStroke(path: Path, color: Color, width: Float) {
    for ((k, a) in Neon.HALO) drawPath(path, color.copy(alpha = color.alpha * a), style = line(width * k))
    drawPath(path, color, style = line(width))
    drawPath(path, lerp(color, Color.White, Neon.CORE_LIFT), style = line(width * Neon.CORE_WIDTH))
}

/** 荧光弧 (进度环): 同 neonStroke, 只是画弧。 */
fun DrawScope.neonArc(color: Color, start: Float, sweep: Float, topLeft: Offset, size: Size, width: Float) {
    for ((k, a) in Neon.ARC_HALO) drawArc(color.copy(alpha = color.alpha * a), start, sweep, false, topLeft, size, style = Stroke(width * k, cap = StrokeCap.Round))
    drawArc(color, start, sweep, false, topLeft, size, style = Stroke(width, cap = StrokeCap.Round))
    drawArc(lerp(color, Color.White, Neon.CORE_LIFT), start, sweep, false, topLeft, size, style = Stroke(width * Neon.CORE_WIDTH, cap = StrokeCap.Round))
}

/** 线下的荧光填充: 贴线处最亮, 很快淡到底。 */
fun neonFill(color: Color, top: Float, bottom: Float): Brush = Brush.verticalGradient(
    0f to color.copy(alpha = Neon.FILL_TOP), .45f to color.copy(alpha = Neon.FILL_MID), 1f to Color.Transparent,
    startY = top, endY = bottom,
)

/** 当前点: 外晕 + 同色环 + 白芯。 */
fun DrawScope.neonDot(center: Offset, color: Color, r: Float) {
    drawCircle(color.copy(alpha = Neon.DOT_HALO), r * 4f, center)
    drawCircle(color.copy(alpha = Neon.DOT_RING), r * 2.2f, center)
    drawCircle(color, r, center)
    drawCircle(Color.White, r * Neon.DOT_CORE, center)
}

/** 荧光柱 / 亮格: 本色由上往下渐隐, 外面一圈同色淡光。 */
fun DrawScope.neonBar(topLeft: Offset, size: Size, color: Color, r: CornerRadius) {
    val g = r.x * 2
    drawRoundRect(color.copy(alpha = Neon.BAR_GLOW), topLeft - Offset(g / 2, g / 2), Size(size.width + g, size.height + g), CornerRadius(r.x + g / 2))
    val fill = Brush.verticalGradient(listOf(color.copy(alpha = Neon.BAR_TOP), color.copy(alpha = Neon.BAR_BOTTOM)), topLeft.y, topLeft.y + size.height)
    drawRoundRect(fill, topLeft, size, r)
}
