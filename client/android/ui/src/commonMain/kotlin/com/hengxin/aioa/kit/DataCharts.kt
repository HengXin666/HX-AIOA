// HX-UI: 无对应件。数据卡右侧的语义图表 (refs/grok-cards.png): 现在竖线把过去与计划分开, 计划是强调色虚线, 目标端点空心环, 区间色块带字, 轴上直接标 avg 与当前值; 柱图只亮当前柱。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.roundToInt

val DATA_CHART_H = 64.dp
private val AXIS_W = 30.dp
private val TICK_ROW = 16.dp
private const val BAND_FILL = 0.14f
private const val AREA_FILL = 0.16f
private const val LINE_ALPHA = 0.55f
private const val PAD = 0.12f
private const val LABEL_SP = 10
private const val BAR_W = 0.62f
// 状态格: 格高, 格间缝, 圆角
val STATUS_H = 18.dp
/** 状态格与细刻度条的格缝。 */
val STATUS_GAP = 1.5.dp
private val CELL_R = 1.5.dp

/** 区间色块: from / to 是横向比例 (0..1), label 写在色块左上。 */
data class ChartBand(val from: Float, val to: Float, val label: String = "")

/** 横轴刻度: at 是横向比例 (0..1); now 的刻度加粗加亮。 */
data class ChartTick(val at: Float, val label: String, val now: Boolean = false)

private class Ink(val line: Color, val faint: Color, val text: Color, val strong: Color, val tm: TextMeasurer, val chart: ChartInk)

@Composable
private fun ink(): Ink {
    val c = Aioa.colors
    val ci = chartInk()
    return Ink(c.textSecondary.copy(alpha = LINE_ALPHA), ci.grid, c.textSecondary, c.text, rememberTextMeasurer(), ci)
}

private fun DrawScope.label(k: Ink, s: String, x: Float, y: Float, color: Color = k.text, bold: Boolean = false, right: Boolean = false) {
    val r = k.tm.measure(s, TextStyle(fontSize = LABEL_SP.sp, color = color, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, fontFeatureSettings = "tnum"))
    val left = (if (right) x - r.size.width else x).coerceIn(0f, (size.width - r.size.width).coerceAtLeast(0f))
    drawText(r, topLeft = Offset(left, y - r.size.height / 2f))
}

private val DASH = PathEffect.dashPathEffect(floatArrayOf(3f, 4f))

/** 轴上的几个标注, 按给的先后排优先级, 太挤的 (竖向不到一行字高加 2dp) 只留先给的那个。 */
private fun DrawScope.axis(k: Ink, marks: List<Triple<Float, String, Color>>) {
    val gap = LABEL_SP.sp.toPx() + 2.dp.toPx()
    val kept = mutableListOf<Float>()
    marks.forEach { (y, s, col) ->
        if (kept.none { abs(it - y) < gap }) {
            kept += y
            label(k, s, size.width, y, col, bold = col != k.text, right = true)
        }
    }
}

private fun DrawScope.drawTicks(k: Ink, ticks: List<ChartTick>, w: Float, y: Float) {
    ticks.forEach { t -> label(k, t.label, t.at * w - if (t.at > 0f) 6.dp.toPx() else 0f, y, if (t.now) k.strong else k.text, bold = t.now) }
}

/**
 * 走势图: past 画在 [0, now] (现在线左边), plan 画在 [now, 1] 是强调色虚线 (有计划时过去用灰线, 没有时过去用强调色加淡填充);
 * avg 是灰虚线, "均值" 写在线的左端 (不进右轴), target 是右端空心环, band 是区间色块; step 为真画阶梯线 (价格, 档位)。
 * 右轴只标 当前值, 上沿 (带 unit), 下沿, 挤了按这个先后留; ticks 一般给起点时间与 "现在"。深色用荧光画法。
 */
@Composable
fun TrendChart(
    past: List<Float>,
    accent: Color,
    modifier: Modifier = Modifier,
    now: Float = 1f,
    plan: List<Float> = emptyList(),
    avg: Float? = null,
    target: Float? = null,
    band: ChartBand? = null,
    ticks: List<ChartTick> = emptyList(),
    lo: Float? = null,
    hi: Float? = null,
    step: Boolean = false,
    fmt: (Float) -> String = { it.roundToInt().toString() },
    unit: String = "",
    height: Dp = DATA_CHART_H,
    delayMs: Int = 0,
) {
    if (past.isEmpty()) return
    val k = ink()
    val accent = k.chart.fix(accent)
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs)
    val all = past + plan + listOfNotNull(avg, target)
    val rawLo = lo ?: all.min()
    val rawHi = hi ?: all.max()
    val span = (rawHi - rawLo).takeIf { it > 0f } ?: 1f
    val bottom = lo ?: (rawLo - span * PAD)
    val top = hi ?: (rawHi + span * PAD)
    Canvas(modifier.fillMaxWidth().height(height + if (ticks.isEmpty()) 0.dp else TICK_ROW)) {
        val w = size.width - AXIS_W.toPx()
        val h = height.toPx()
        val t0 = 6.dp.toPx()
        fun y(v: Float) = t0 + (top - v) / (top - bottom) * (h - t0)
        val nowX = w * now.coerceIn(0f, 1f)
        listOf(top, bottom).forEach { drawLine(k.faint, Offset(0f, y(it)), Offset(w, y(it)), 1f) }
        band?.let { b ->
            drawRect(accent.copy(alpha = BAND_FILL), Offset(w * b.from, t0), Size(w * (b.to - b.from), h - t0))
            if (b.label.isNotEmpty()) label(k, b.label, w * b.from + 4.dp.toPx(), t0 + 7.dp.toPx(), accent)
        }
        avg?.let {
            drawLine(k.line, Offset(0f, y(it)), Offset(w, y(it)), 1f, pathEffect = DASH)
            // 写在线左端上方; 和区间色块的字挤在一起时改到右端线下方
            val up = y(it) - 7.dp.toPx()
            val crowded = band?.label?.isNotEmpty() == true && abs(up - (t0 + 7.dp.toPx())) < LABEL_SP.sp.toPx() * 2
            if (crowded) label(k, AVG_LABEL, w - 2.dp.toPx(), y(it) + 7.dp.toPx(), right = true) else label(k, AVG_LABEL, 0f, up)
        }
        val dx = if (past.size > 1) nowX / (past.size - 1) else 0f
        val pts = past.mapIndexed { i, v -> Offset(i * dx, y(v)) }
        val line = Path().apply {
            moveTo(pts[0].x, pts[0].y)
            for (i in 1 until pts.size) {
                if (step) lineTo(pts[i].x, pts[i - 1].y)
                lineTo(pts[i].x, pts[i].y)
            }
        }
        val gray = plan.isNotEmpty()
        val stroke = 1.5f.dp.toPx()
        clipRect(right = size.width * p) {
            if (!gray) {
                val area = Path().apply { addPath(line); lineTo(pts.last().x, h); lineTo(0f, h); close() }
                drawPath(area, if (neon) neonFill(accent, t0, h) else Brush.verticalGradient(listOf(accent.copy(alpha = AREA_FILL), Color.Transparent), t0, h))
            }
            when {
                gray -> drawPath(line, k.line, style = Stroke(stroke, cap = StrokeCap.Round))
                neon -> neonStroke(line, accent, stroke)
                else -> drawPath(line, accent, style = Stroke(stroke, cap = StrokeCap.Round))
            }
        }
        drawLine(k.faint, Offset(nowX, t0), Offset(nowX, h), 1f)
        val cur = pts.last()
        if (plan.isNotEmpty() && p >= 1f) {
            val px = (w - nowX) / plan.size
            val f = Path().apply {
                moveTo(cur.x, cur.y)
                plan.forEachIndexed { i, v -> val x = nowX + (i + 1) * px; if (step) lineTo(x, y(if (i == 0) past.last() else plan[i - 1])); lineTo(x, y(v)) }
            }
            drawPath(f, accent, style = Stroke(stroke, pathEffect = DASH))
        }
        target?.let { drawCircle(accent, 3.5f.dp.toPx(), Offset(w, y(it)), style = Stroke(stroke)) }
        if (neon) neonDot(cur, accent, 2.5f.dp.toPx()) else {
            drawCircle(k.strong, 3.dp.toPx(), cur)
            drawCircle(k.line, 7.dp.toPx(), cur, style = Stroke(1f))
        }
        val marks = buildList {
            add(Triple(y(past.last()), fmt(past.last()) + unit, k.strong))
            add(Triple(y(top), fmt(top) + unit, k.text))
            add(Triple(y(bottom), fmt(bottom), k.text))
            target?.let { add(Triple(y(it), fmt(it), accent)) }
        }
        axis(k, marks)
        if (ticks.isNotEmpty()) drawTicks(k, ticks, w, h + 9.dp.toPx())
    }
}

/**
 * 柱图: 其余柱压暗, 只亮 current 那根并在头上标值 (深色是荧光柱), target 是灰虚线并标在轴上; labels 与柱一一对应, 空串不画, 当前刻度加亮。
 */
@Composable
fun FocusBars(
    values: List<Float>,
    accent: Color,
    modifier: Modifier = Modifier,
    current: Int = values.lastIndex,
    labels: List<String> = emptyList(),
    target: Float? = null,
    lo: Float = 0f,
    hi: Float? = null,
    fmt: (Float) -> String = { it.roundToInt().toString() },
    unit: String = "",
    height: Dp = DATA_CHART_H,
    delayMs: Int = 0,
) {
    if (values.isEmpty()) return
    val k = ink()
    val accent = k.chart.fix(accent)
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs)
    val top = hi ?: (listOfNotNull(values.max(), target).max().takeIf { it > lo } ?: (lo + 1f))
    Canvas(modifier.fillMaxWidth().height(height + if (labels.isEmpty()) 0.dp else TICK_ROW)) {
        val w = size.width - AXIS_W.toPx()
        val h = height.toPx()
        val t0 = 12.dp.toPx()
        fun y(v: Float) = t0 + (top - v.coerceIn(lo, top)) / (top - lo) * (h - t0)
        listOf(top, lo).forEach { drawLine(k.faint, Offset(0f, y(it)), Offset(w, y(it)), 1f) }
        val slot = w / values.size
        val bw = slot * BAR_W
        val r = CornerRadius(2.dp.toPx())
        values.forEachIndexed { i, v ->
            val vy = h - (h - y(v)) * p
            val at = Offset(i * slot + (slot - bw) / 2, vy)
            val sz = Size(bw, (h - vy).coerceAtLeast(1f))
            if (i == current && neon) neonBar(at, sz, accent, r)
            else drawRoundRect(if (i == current) accent else accent.copy(alpha = k.chart.dim), at, sz, r)
            labels.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { s ->
                label(k, s, i * slot + slot / 2 - 5.dp.toPx(), h + 9.dp.toPx(), if (i == current) k.strong else k.text, bold = i == current)
            }
        }
        target?.let { drawLine(k.line, Offset(0f, y(it)), Offset(w, y(it)), 1f, pathEffect = DASH) }
        values.getOrNull(current)?.let { v -> if (p >= 1f) label(k, fmt(v), current * slot + slot / 2 - 6.dp.toPx(), y(v) - 8.dp.toPx(), k.strong, bold = true) }
        axis(k, listOfNotNull(Triple(y(top), fmt(top) + unit, k.text), Triple(y(lo), fmt(lo), k.text), target?.let { Triple(y(it), fmt(it), k.text) }))
    }
}

private const val AVG_LABEL = "均值"

/** 状态格的一格: 正常 / 降级 (慢, 部分失败) / 宕机 / 没有数据。 */
enum class CellStatus(val label: String) { Up("正常"), Degraded("降级"), Down("宕机"), NoData("无数据") }

@Composable
private fun statusColors(): Map<CellStatus, Color> {
    val c = Aioa.colors
    val ci = chartInk()
    return mapOf(CellStatus.Up to ci.fix(c.success), CellStatus.Degraded to ci.fix(c.warning), CellStatus.Down to ci.fix(c.danger), CellStatus.NoData to ci.track)
}

/**
 * 状态格 (可用率, 心跳): 一格一个时段, 细格 + 小缝 + 1.5dp 圆角, 按状态上语义色 (没有数据是暗轨), 一眼看出哪段出过事;
 * ticks 标在格下 (起点时间, "现在")。放在 [DataCard] 里时配 chartBelow 铺满。
 */
@Composable
fun StatusCells(cells: List<CellStatus>, modifier: Modifier = Modifier, ticks: List<ChartTick> = emptyList(), height: Dp = STATUS_H, delayMs: Int = 0) {
    if (cells.isEmpty()) return
    val k = ink()
    val colors = statusColors()
    val p = rememberReveal(delayMs, 900)
    Canvas(modifier.fillMaxWidth().height(height + if (ticks.isEmpty()) 0.dp else TICK_ROW)) {
        val gap = STATUS_GAP.toPx()
        val n = cells.size
        val cw = ((size.width - gap * (n - 1)) / n).coerceAtLeast(1f)
        val h = height.toPx()
        val r = CornerRadius(CELL_R.toPx())
        val shown = (n * p).roundToInt()
        cells.forEachIndexed { i, s ->
            drawRoundRect(if (i < shown) colors.getValue(s) else k.chart.track, Offset(i * (cw + gap), 0f), Size(cw, h), r)
        }
        if (ticks.isNotEmpty()) drawTicks(k, ticks, size.width, h + 9.dp.toPx())
    }
}

/** 状态格的图例: 出现过的状态各一项, 色点 + 名称 + 占比。 */
@Composable
fun StatusLegend(cells: List<CellStatus>, modifier: Modifier = Modifier) {
    if (cells.isEmpty()) return
    val colors = statusColors()
    val parts = CellStatus.entries.mapNotNull { s ->
        val n = cells.count { it == s }
        if (n == 0) null else TickPart(n.toFloat() / cells.size, colors.getValue(s), s.label)
    }
    TickLegend(parts, modifier)
}
