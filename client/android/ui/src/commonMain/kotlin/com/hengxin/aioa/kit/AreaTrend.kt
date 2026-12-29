package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.ChartRef
import com.hengxin.hxui.chartPalette
import com.hengxin.hxui.rememberReveal

// 面积走势 (同 Web @hx/ui/data AreaTrend + 主机详情的参考线叠层, #167 探针样式 v3): 固定 0 到 top 的纵轴, 多个系列共用一条时间轴,
// 值为 null 的格断开不补, refs 画虚线参考线 (80% / 90%, 核数, 85°C), 标签写在线右端; 纵轴五档刻度, 横轴均匀取 5 个时刻
private const val Y_TICKS = 4
private const val X_TICKS = 5
private const val AREA_TOP = 0.28f
private const val LABEL_SP = 10
private const val REF_ALPHA = 0.85f
private val AXIS_GAP = 4.dp
private val TOP_PAD = 8.dp

/** 一个系列: values 与 labels 一一对应, null 是这一格没有数据。 */
data class AreaSeries(val label: String, val values: List<Float?>, val color: Color)

@Composable
fun AreaTrend(
    labels: List<String>,
    series: List<AreaSeries>,
    top: Float,
    modifier: Modifier = Modifier,
    refs: List<ChartRef> = emptyList(),
    fmt: (Float) -> String = { it.toString() },
    height: Dp = 150.dp,
) {
    val n = labels.size
    if (n < 2 || top <= 0f) return
    val c = Aioa.colors
    val pal = chartPalette()
    val measurer = rememberTextMeasurer()
    val reveal = rememberReveal()
    val small = TextStyle(color = pal.axis, fontSize = LABEL_SP.sp, fontFeatureSettings = "tnum")
    Canvas(modifier.fillMaxWidth().height(height)) {
        val widest = (0..Y_TICKS).maxOf { measurer.measure(fmt(top * it / Y_TICKS), small).size.width }
        val left = widest + AXIS_GAP.toPx()
        val xh = measurer.measure("00:00", small).size.height
        val t0 = TOP_PAD.toPx()
        val bottom = size.height - xh - AXIS_GAP.toPx()
        val w = size.width - left
        fun x(i: Int) = left + i * w / (n - 1)
        fun y(v: Float) = bottom - (v.coerceIn(0f, top) / top) * (bottom - t0)
        for (k in 0..Y_TICKS) {
            val v = top * k / Y_TICKS
            drawLine(pal.grid, Offset(left, y(v)), Offset(size.width, y(v)), 1f)
            val t = measurer.measure(fmt(v), small)
            drawText(t, topLeft = Offset(left - AXIS_GAP.toPx() - t.size.width, y(v) - t.size.height / 2))
        }
        for (k in 0 until X_TICKS) {
            val i = k * (n - 1) / (X_TICKS - 1)
            val t = measurer.measure(labels[i], small)
            drawText(t, topLeft = Offset((x(i) - t.size.width / 2).coerceIn(left, size.width - t.size.width), bottom + AXIS_GAP.toPx()))
        }
        clipRect(right = left + w * reveal) {
            series.forEach { s ->
                // 连续有值的一段一条线 + 一块渐隐填充; 单独一点画个小圆
                var run = mutableListOf<Offset>()
                fun flush() {
                    if (run.size == 1) drawCircle(s.color, 1.5.dp.toPx(), run[0])
                    if (run.size > 1) {
                        val line = Path().apply { run.forEachIndexed { i, o -> if (i == 0) moveTo(o.x, o.y) else lineTo(o.x, o.y) } }
                        val area = Path().apply { addPath(line); lineTo(run.last().x, bottom); lineTo(run.first().x, bottom); close() }
                        drawPath(area, Brush.verticalGradient(listOf(s.color.copy(alpha = AREA_TOP), Color.Transparent), t0, bottom))
                        drawPath(line, s.color, style = Stroke(1.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                    }
                    run = mutableListOf()
                }
                s.values.forEachIndexed { i, v -> if (v == null || !v.isFinite()) flush() else run += Offset(x(i), y(v)) }
                flush()
            }
        }
        val dash = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
        refs.filter { it.value <= top }.forEachIndexed { i, r ->
            val ry = y(r.value)
            drawLine(r.color.copy(alpha = REF_ALPHA), Offset(left, ry), Offset(size.width, ry), 1.dp.toPx(), pathEffect = dash)
            val t = measurer.measure(r.label, small.copy(color = r.color))
            // 两条挨得近 (80 / 90) 时一条写在线上, 一条写在线下, 不叠
            val below = i % 2 == 1 && refs.size > 1
            val ty = if (below) ry + 1.dp.toPx() else ry - t.size.height - 1.dp.toPx()
            drawText(t, topLeft = Offset(size.width - t.size.width - 2.dp.toPx(), ty.coerceIn(0f, bottom - t.size.height)))
        }
        drawLine(c.border, Offset(left, bottom), Offset(size.width, bottom), 1f)
    }
}
