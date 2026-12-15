// HX-UI: 无对应件。数据卡家族补的几种图 (refs/grok-cards.png, refs/activity-card.png 的画法): 热力格, 堆叠柱 (只亮当前柱), 分段环, 迷你火花线。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerInputScope
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import kotlin.math.abs

// 热力格四档的不透明度 (0 档是暗格), 格间距占格宽的比例
private val HEAT_ALPHA = listOf(0.28f, 0.5f, 0.75f, 1f)
private const val HEAT_GAP = 0.24f
private const val AREA = 0.16f
private const val RING_GAP_DEG = 3f
private const val FULL_DEG = 360f
private const val TOP_DEG = -90f
private const val LABEL_SP = 10
private const val BAR_W = 0.62f
private val AXIS_W = 30.dp
private val TICK_ROW = 16.dp
const val EMPTY_TEXT = "暂无数据"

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
    val ink = chartInk()
    val accent = ink.fix(accent)
    val empty = ink.track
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
    val ink = chartInk()
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(low, c.textSecondary, 11)
        (listOf(ink.track) + HEAT_ALPHA.map { ink.fix(accent).copy(alpha = it) }).forEach { col ->
            Canvas(Modifier.size(10.dp)) { drawRoundRect(col, cornerRadius = CornerRadius(2.dp.toPx())) }
        }
        Text(high, c.textSecondary, 11)
    }
}

/**
 * 堆叠柱: 每根柱是几段 (stacks[i][k] 用 colors[k]), 其余柱压暗, 只亮 current 那根并在头上标合计 (current < 0 时全亮, 周报那种);
 * 左边无轴, 右轴标 上沿 (带 unit) / 一半 / 0 三条网格; labels 与柱一一对应, 空串不画; legend 与 colors 对应, 给了就在图下出图例 (名称 + 占比);
 * line 是叠在上面的折线 (同一刻度, 如 "我看过的")。全是 0 时画 [empty] 占位, 高度不变。合并 / 新开 / 关闭这种同一天几类事用它。
 */
@Composable
fun StackBars(
    stacks: List<List<Float>>,
    colors: List<Color>,
    modifier: Modifier = Modifier,
    current: Int = stacks.lastIndex,
    labels: List<String> = emptyList(),
    legend: List<String> = emptyList(),
    line: List<Float> = emptyList(),
    lineColor: Color = Aioa.colors.text,
    unit: String = "",
    empty: String = EMPTY_TEXT,
    fmt: (Float) -> String = { it.roundToInt().toString() },
    height: Dp = DATA_CHART_H,
    delayMs: Int = 0,
) {
    if (colors.isEmpty()) return
    val c = Aioa.colors
    val ink = chartInk()
    val tm = rememberTextMeasurer()
    val neon = Aioa.tokens.dark
    val p = rememberReveal(delayMs)
    val cols = colors.map(ink::fix)
    val totals = stacks.map { it.sum() }
    val top = (totals + line).maxOrNull()?.takeIf { it > 0f }
    val box = modifier.fillMaxWidth().height(height + if (labels.isEmpty()) 0.dp else TICK_ROW)
    if (top == null) {
        Box(box, contentAlignment = Alignment.Center) { Text(empty, c.textSecondary, 12) }
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(box) {
            val w = size.width - AXIS_W.toPx()
            val h = height.toPx()
            val t0 = 12.dp.toPx()
            val unitH = (h - t0) / top * p
            val mid = (t0 + h) / 2
            listOf(t0, mid, h).forEach { drawLine(ink.grid, Offset(0f, it), Offset(w, it), 1f) }
            val slot = w / stacks.size
            val bw = slot * BAR_W
            val r = CornerRadius(2.dp.toPx())
            stacks.forEachIndexed { i, parts ->
                var y = h
                val x = i * slot + (slot - bw) / 2
                val lit = current < 0 || i == current
                parts.forEachIndexed { k, v ->
                    if (v <= 0f) return@forEachIndexed
                    val bh = (v * unitH).coerceAtLeast(1f)
                    y -= bh
                    val col = cols[k % cols.size]
                    val at = Offset(x, y)
                    val sz = Size(bw, bh - if (y > t0) 1f else 0f)
                    if (i == current && neon) neonBar(at, sz, col, r)
                    else drawRoundRect(if (lit) col else col.copy(alpha = ink.dim), at, sz, r)
                }
                labels.getOrNull(i)?.takeIf { it.isNotEmpty() }?.let { s ->
                    chartLabel(tm, s, x + bw / 2 - 5.dp.toPx(), h + 9.dp.toPx(), if (i == current) c.text else c.textSecondary, bold = i == current)
                }
            }
            if (line.isNotEmpty()) {
                val pts = line.mapIndexed { i, v -> Offset(i * slot + slot / 2, h - v * unitH) }
                pts.zipWithNext { a, b -> drawLine(lineColor, a, b, 2.dp.toPx(), StrokeCap.Round) }
                pts.forEach { drawCircle(lineColor, 3.dp.toPx(), it) }
            }
            if (p >= 1f && current >= 0) totals.getOrNull(current)?.let { v ->
                chartLabel(tm, fmt(v), current * slot + slot / 2 - 6.dp.toPx(), h - v * unitH - 8.dp.toPx(), c.text, bold = true)
            }
            chartLabel(tm, fmt(top) + unit, size.width, t0, c.textSecondary, right = true)
            chartLabel(tm, fmt(top / 2), size.width, mid, c.textSecondary, right = true)
            chartLabel(tm, "0", size.width, h, c.textSecondary, right = true)
        }
        if (legend.isNotEmpty()) {
            val sums = cols.indices.map { k -> stacks.sumOf { it.getOrElse(k) { 0f }.toDouble() }.toFloat() }
            val all = sums.sum().takeIf { it > 0f } ?: 1f
            TickLegend(legend.mapIndexed { k, name -> TickPart(sums.getOrElse(k) { 0f } / all, cols[k % cols.size], name) })
        }
    }
}

/**
 * 分段环: 一圈按 parts 依次上色 (成功 / 失败 / 取消这种同一总量的几类), 段间留小缝, 剩下的是暗轨;
 * 中间放 content (多是 [BigNumber])。深色时段用荧光弧。
 */
@Composable
fun RingMeter(parts: List<TickPart>, modifier: Modifier = Modifier, size: Dp = 72.dp, stroke: Dp = 6.dp, delayMs: Int = 0, content: @Composable () -> Unit = {}) {
    val ink = chartInk()
    val track = ink.track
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
                val col = ink.fix(part.color)
                if (neon) neonArc(col, at, sweep, tl, sz, sw)
                else drawArc(col, at, sweep, false, tl, sz, style = Stroke(sw, cap = StrokeCap.Butt))
                at += sweep + gap
            }
        }
        content()
    }
}

/**
 * 迷你火花线: 只有一条线 + 末端点 + 淡填充, 不画轴; 行尾或大读数旁边看个走向。深色用荧光线; plain 只画实线与末端点 (琉璃行里不加光晕与渐变)。
 * 给了 [tip] 可以读数 (#710, 同 Web KitSpark): 鼠标悬停, 手指按住或横向拖动出竖线, 最近的点与气泡 (tip 给第 i 个点的文字), 松手 / 移开消失;
 * 竖着滑交给外层滚动; 这时按下由它接管, 没按住也没横拖就松手算点一下 ([onTap], 卡片里传 "点卡片" 的去向)。[pinned] 固定读第几个点 (截图用)。
 */
@Composable
fun MiniSpark(
    values: List<Float>,
    accent: Color,
    modifier: Modifier = Modifier,
    height: Dp = 28.dp,
    delayMs: Int = 0,
    plain: Boolean = false,
    tip: ((Int) -> String)? = null,
    pinned: Int? = null,
    onTap: (() -> Unit)? = null,
) {
    if (values.size < 2) return
    val accent = chartInk().fix(accent)
    val c = Aioa.colors
    val neon = Aioa.tokens.dark && !plain
    val reveal = rememberReveal(delayMs)
    val p = if (LocalReduceMotion.current) 1f else reveal
    val lo = values.min()
    val span = (values.max() - lo).takeIf { it > 0f } ?: 1f
    val tm = rememberTextMeasurer()
    var touch by remember { mutableStateOf<Float?>(null) }
    val tap by rememberUpdatedState(onTap)
    val read = if (tip == null) Modifier else Modifier.pointerInput(values) { sparkTouch({ touch = it }) { tap?.invoke() } }
    Canvas(modifier.height(height).then(read)) {
        val pad = 3.dp.toPx()
        val h = size.height - pad * 2
        val dx = size.width / (values.size - 1)
        val pts = values.mapIndexed { i, v -> Offset(i * dx, pad + (1 - (v - lo) / span) * h) }
        val line = Path().apply { moveTo(pts[0].x, pts[0].y); pts.drop(1).forEach { lineTo(it.x, it.y) } }
        val area = Path().apply { addPath(line); lineTo(pts.last().x, size.height); lineTo(0f, size.height); close() }
        clipRect(right = size.width * p) {
            if (!plain) drawPath(area, Brush.verticalGradient(listOf(accent.copy(alpha = AREA), Color.Transparent)))
            if (neon) neonStroke(line, accent, 1.5f.dp.toPx())
            else drawPath(line, accent, style = Stroke(1.5f.dp.toPx(), cap = StrokeCap.Round))
        }
        if (p >= 1f) {
            if (neon) neonDot(pts.last(), accent, 2.5f.dp.toPx()) else drawCircle(accent, 2.5f.dp.toPx(), pts.last())
        }
        val active = touch?.let { ((it / dx) + 0.5f).toInt().coerceIn(0, values.lastIndex) } ?: pinned?.coerceIn(0, values.lastIndex)
        if (tip != null && active != null) sparkTip(tm, pts[active], tip(active), accent, c.textSecondary, c.background)
    }
}

private const val SPARK_CURSOR_ALPHA = 0.8f

/** 读数: 竖线贯穿图高, 点 (底色描边), 气泡贴在图上沿外 (迷你图很矮, 气泡伸出上沿, 左右不出图)。 */
private fun DrawScope.sparkTip(tm: TextMeasurer, at: Offset, text: String, accent: Color, line: Color, halo: Color) {
    drawLine(line.copy(alpha = SPARK_CURSOR_ALPHA), Offset(at.x, 0f), Offset(at.x, size.height), 1.dp.toPx())
    drawCircle(halo, 4.5f.dp.toPx(), at)
    drawCircle(accent, 3.dp.toPx(), at)
    val t = tm.measure(text, TextStyle(fontSize = 11.sp, color = contrastOn(accent), fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum"))
    val padX = 7.dp.toPx()
    val padY = 3.dp.toPx()
    val bw = t.size.width + padX * 2
    val bh = t.size.height + padY * 2
    val bx = (at.x - bw / 2).coerceIn(0f, (size.width - bw).coerceAtLeast(0f))
    val by = -bh - 4.dp.toPx()
    drawRoundRect(accent, Offset(bx, by), Size(bw, bh), CornerRadius(bh / 2))
    drawText(t, topLeft = Offset(bx + padX, by + padY))
}

/**
 * 迷你图的手势: 鼠标只看悬停; 手指按下先接管 (卡片不再当成点按), 按住到长按时长或横向先过手势阈值就开始读数并跟手, 松手清掉;
 * 竖向先过阈值就放手给外层滚动; 都没有就松手算 [onTap]。
 */
private suspend fun PointerInputScope.sparkTouch(set: (Float?) -> Unit, onTap: () -> Unit) = awaitEachGesture {
    val first = awaitPointerEvent()
    val ch = first.changes.first()
    if (ch.type == PointerType.Mouse) {
        when (first.type) {
            PointerEventType.Move, PointerEventType.Enter -> set(ch.position.x)
            PointerEventType.Exit -> set(null)
        }
        return@awaitEachGesture
    }
    if (first.type != PointerEventType.Press) return@awaitEachGesture
    ch.consume()
    val slop = viewConfiguration.touchSlop
    var total = Offset.Zero
    var last = ch.position
    // 按住到时 (超时) 也是读数; 松手是点按; 竖向先过阈值或被别人吃掉是让给外层
    val mode = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) {
        var m = TOUCH_WAIT
        while (m == TOUCH_WAIT) {
            val c = awaitPointerEvent().changes.firstOrNull { it.id == ch.id }
            m = when {
                c == null || c.isConsumed -> TOUCH_YIELD
                !c.pressed -> { c.consume(); TOUCH_TAP }
                else -> {
                    total += c.positionChange()
                    last = c.position
                    when {
                        abs(total.x) > slop && abs(total.x) >= abs(total.y) -> { c.consume(); TOUCH_READ }
                        abs(total.y) > slop -> TOUCH_YIELD
                        else -> TOUCH_WAIT
                    }
                }
            }
        }
        m
    } ?: TOUCH_READ
    when (mode) {
        TOUCH_TAP -> onTap()
        TOUCH_READ -> {
            set(last.x)
            while (true) {
                val c = awaitPointerEvent().changes.firstOrNull { it.id == ch.id } ?: break
                c.consume()
                if (!c.pressed) break
                set(c.position.x)
            }
            set(null)
        }
        else -> set(null)
    }
}

private const val TOUCH_WAIT = 0
private const val TOUCH_TAP = 1
private const val TOUCH_READ = 2
private const val TOUCH_YIELD = 3
