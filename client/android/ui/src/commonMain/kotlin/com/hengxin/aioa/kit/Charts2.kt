// HX-UI: 无对应件。数据卡家族补的几种图 (refs/grok-cards.png, refs/activity-card.png 的画法): 热力格, 堆叠柱 (只亮当前柱), 分段环, 迷你火花线。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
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
import kotlin.math.roundToInt

// 热力格四档的不透明度 (0 档是暗格), 格间距占格宽的比例
private val HEAT_ALPHA = listOf(0.28f, 0.5f, 0.75f, 1f)
private const val HEAT_GAP = 0.24f
private const val HEAT_EMPTY = 0.07f
private const val DIM = 0.38f
private const val FAINT = 0.10f
private const val AREA = 0.16f
private const val RING_GAP_DEG = 3f
private const val FULL_DEG = 360f
private const val TOP_DEG = -90f
private const val LABEL_SP = 10
private const val BAR_W = 0.62f
private val AXIS_W = 30.dp
private val TICK_ROW = 16.dp

private fun DrawScope.chartLabel(tm: TextMeasurer, s: String, x: Float, y: Float, color: Color, bold: Boolean = false, right: Boolean = false) {
    val r = tm.measure(s, TextStyle(fontSize = LABEL_SP.sp, color = color, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal, fontFeatureSettings = "tnum"))
    val left = (if (right) x - r.size.width else x).coerceIn(0f, (size.width - r.size.width).coerceAtLeast(0f))
    drawText(r, topLeft = Offset(left, y - r.size.height / 2f))
}

/**
 * 热力格: 一列一周 (rows 行), levels 是 0..4 的档位, 负数是补位格不画; 有提交的格按档位用 accent 的深浅,
 * 0 档是暗格; highlight 那格 (今天) 描一圈正文色。宽度铺满, 高度按格子比例算; 深色时最高档用荧光柱。
 */
@Composable
fun HeatCells(levels: List<Int>, rows: Int, accent: Color, modifier: Modifier = Modifier, highlight: Int = -1, delayMs: Int = 0) {
    if (levels.isEmpty() || rows <= 0) return
    val cols = (levels.size + rows - 1) / rows
    val c = Aioa.colors
    val empty = c.text.copy(alpha = HEAT_EMPTY)
    val ring = c.text
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs, 900)
    val ratio = (cols * (1 + HEAT_GAP) - HEAT_GAP) / (rows * (1 + HEAT_GAP) - HEAT_GAP)
    Canvas(modifier.fillMaxWidth().aspectRatio(ratio)) {
        val cell = size.width / (cols * (1 + HEAT_GAP) - HEAT_GAP)
        val step = cell * (1 + HEAT_GAP)
        val r = CornerRadius(cell * 0.22f)
        val shown = (cols * p).roundToInt()
        levels.forEachIndexed { i, lv ->
            if (lv < 0) return@forEachIndexed
            val col = i / rows
            val o = Offset(col * step, (i % rows) * step)
            val sz = Size(cell, cell)
            val on = lv > 0 && col < shown
            when {
                on && neon && lv >= HEAT_ALPHA.size -> neonBar(o, sz, accent, r)
                on -> drawRoundRect(accent.copy(alpha = HEAT_ALPHA[(lv - 1).coerceIn(0, HEAT_ALPHA.lastIndex)]), o, sz, r)
                else -> drawRoundRect(empty, o, sz, r)
            }
            if (i == highlight) drawRoundRect(ring, o - Offset(1.5f, 1.5f), Size(cell + 3f, cell + 3f), r, style = Stroke(1.dp.toPx()))
        }
    }
}

/** 热力格的图例: "少" 五格由暗到亮 "多", 放在热力格下面靠右。 */
@Composable
fun HeatScale(accent: Color, modifier: Modifier = Modifier, low: String = "少", high: String = "多") {
    val c = Aioa.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(low, c.textSecondary, 11)
        (listOf(c.text.copy(alpha = HEAT_EMPTY)) + HEAT_ALPHA.map { accent.copy(alpha = it) }).forEach { col ->
            Canvas(Modifier.size(10.dp)) { drawRoundRect(col, cornerRadius = CornerRadius(2.dp.toPx())) }
        }
        Text(high, c.textSecondary, 11)
    }
}

/**
 * 堆叠柱: 每根柱是几段 (stacks[i][k] 用 colors[k]), 其余柱压暗, 只亮 current 那根并在头上标合计;
 * labels 与柱一一对应, 空串不画。合并 / 新开 / 关闭这种同一天几类事用它, 比几条线叠在一起好读。
 */
@Composable
fun StackBars(
    stacks: List<List<Float>>,
    colors: List<Color>,
    modifier: Modifier = Modifier,
    current: Int = stacks.lastIndex,
    labels: List<String> = emptyList(),
    fmt: (Float) -> String = { it.roundToInt().toString() },
    height: Dp = DATA_CHART_H,
    delayMs: Int = 0,
) {
    if (stacks.isEmpty() || colors.isEmpty()) return
    val c = Aioa.colors
    val tm = rememberTextMeasurer()
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs)
    val totals = stacks.map { it.sum() }
    val top = totals.max().takeIf { it > 0f } ?: 1f
    val faint = c.text.copy(alpha = FAINT)
    Canvas(modifier.fillMaxWidth().height(height + if (labels.isEmpty()) 0.dp else TICK_ROW)) {
        val w = size.width - AXIS_W.toPx()
        val h = height.toPx()
        val t0 = 12.dp.toPx()
        val unit = (h - t0) / top * p
        listOf(t0, h).forEach { drawLine(faint, Offset(0f, it), Offset(w, it), 1f) }
        val slot = w / stacks.size
        val bw = slot * BAR_W
        val r = CornerRadius(2.dp.toPx())
        stacks.forEachIndexed { i, parts ->
            var y = h
            val x = i * slot + (slot - bw) / 2
            parts.forEachIndexed { k, v ->
                if (v <= 0f) return@forEachIndexed
                val bh = (v * unit).coerceAtLeast(1f)
                y -= bh
                val col = colors[k % colors.size]
                val at = Offset(x, y)
                val sz = Size(bw, bh - if (y > t0) 1f else 0f)
                if (i == current && neon) neonBar(at, sz, col, r)
                else drawRoundRect(if (i == current) col else col.copy(alpha = DIM), at, sz, r)
            }
            labels.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { s ->
                chartLabel(tm, s, x + bw / 2 - 5.dp.toPx(), h + 9.dp.toPx(), if (i == current) c.text else c.textSecondary, bold = i == current)
            }
        }
        if (p >= 1f) totals.getOrNull(current)?.let { v ->
            chartLabel(tm, fmt(v), current * slot + slot / 2 - 6.dp.toPx(), h - v * unit - 8.dp.toPx(), c.text, bold = true)
        }
        chartLabel(tm, fmt(top), size.width, t0, c.textSecondary, right = true)
        chartLabel(tm, "0", size.width, h, c.textSecondary, right = true)
    }
}

/**
 * 分段环: 一圈按 parts 依次上色 (成功 / 失败 / 取消这种同一总量的几类), 段间留小缝, 剩下的是暗轨;
 * 中间放 content (多是 [BigNumber])。深色时段用荧光弧。
 */
@Composable
fun RingMeter(parts: List<TickPart>, modifier: Modifier = Modifier, size: Dp = 72.dp, stroke: Dp = 6.dp, delayMs: Int = 0, content: @Composable () -> Unit = {}) {
    val track = Aioa.colors.text.copy(alpha = FAINT)
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs, 900)
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val sw = stroke.toPx()
            val tl = Offset(sw / 2, sw / 2)
            val sz = Size(this.size.width - sw, this.size.height - sw)
            drawArc(track, 0f, FULL_DEG, false, tl, sz, style = Stroke(sw))
            val shown = parts.filter { it.fraction > 0f }
            val gap = if (shown.size > 1) RING_GAP_DEG else 0f
            var at = TOP_DEG
            shown.forEach { part ->
                val sweep = (part.fraction.coerceIn(0f, 1f) * FULL_DEG * p - gap).coerceAtLeast(0.5f)
                if (neon) neonArc(part.color, at, sweep, tl, sz, sw)
                else drawArc(part.color, at, sweep, false, tl, sz, style = Stroke(sw, cap = StrokeCap.Butt))
                at += sweep + gap
            }
        }
        content()
    }
}

/** 迷你火花线: 只有一条线 + 末端点 + 淡填充, 不画轴; 行尾或大读数旁边看个走向。深色用荧光线。 */
@Composable
fun MiniSpark(values: List<Float>, accent: Color, modifier: Modifier = Modifier, height: Dp = 28.dp, delayMs: Int = 0) {
    if (values.size < 2) return
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs)
    val lo = values.min()
    val span = (values.max() - lo).takeIf { it > 0f } ?: 1f
    Canvas(modifier.height(height)) {
        val pad = 3.dp.toPx()
        val h = size.height - pad * 2
        val dx = size.width / (values.size - 1)
        val pts = values.mapIndexed { i, v -> Offset(i * dx, pad + (1 - (v - lo) / span) * h) }
        val line = Path().apply { moveTo(pts[0].x, pts[0].y); pts.drop(1).forEach { lineTo(it.x, it.y) } }
        val area = Path().apply { addPath(line); lineTo(pts.last().x, size.height); lineTo(0f, size.height); close() }
        clipRect(right = size.width * p) {
            drawPath(area, Brush.verticalGradient(listOf(accent.copy(alpha = AREA), Color.Transparent)))
            if (neon) neonStroke(line, accent, 1.5f.dp.toPx())
            else drawPath(line, accent, style = Stroke(1.5f.dp.toPx(), cap = StrokeCap.Round))
        }
        if (p >= 1f) {
            if (neon) neonDot(pts.last(), accent, 2.5f.dp.toPx()) else drawCircle(accent, 2.5f.dp.toPx(), pts.last())
        }
    }
}
