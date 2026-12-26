package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import com.hengxin.hxui.kitClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Dot
import com.hengxin.hxui.Text
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.hypot

// Agent 看板的时间轴 (#17938, 照 Orca「Bot 工作面板」, 同 Web BotChart.tsx): 左列成员, 右边一人一条紧凑轨道, 顶上刻度尺;
// 相邻时段在屏上连成一块, 点哪块就在下面列出那块的明细; 手指横拖出一条竖线, 刻度尺上读时刻, 手指下那一行读值 (在干活哪段 / 空闲), 松手留着, 轻点空白收起;
// 范围 4 档 + 缩放 (按钮 1/2/4×, 双指 1 到 8×), 放大后横拖刻度尺平移。

private val ROW_H = 30.dp
private val RULER_H = 22.dp
private val NAME_W = 92.dp
private val BAR_H = 12.dp

/** 截图台用: 给定读值位置 (占轨道宽的比例, 第几行) 与点开的块, 静态画出交互后的样子。 */
data class BotChartPreset(val range: BotRange = BotRange.DAY, val zoom: Float = 1f, val probe: Pair<Float, Int>? = null, val open: Pair<Int, Int>? = null)

@Composable
fun BotChart(rows: List<BotRow>, now: Long, alpha: Float, preset: BotChartPreset = BotChartPreset()) {
    val c = Aioa.colors
    var range by rememberSaveable { mutableStateOf(preset.range) }
    var zoom by remember { mutableFloatStateOf(preset.zoom) }
    var probe by remember { mutableStateOf<Offset?>(null) }
    var open by remember { mutableStateOf<Pair<Int, Long>?>(null) }
    val scroll = rememberScrollState()
    val scope = rememberCoroutineScope()
    val period = windowFor(range, now)
    val lanes = rows.map { partsOf(it, now) }
    var chartW by remember { mutableFloatStateOf(1f) }
    var gapPx by remember { mutableFloatStateOf(MERGE_GAP_PX) }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            BotRange.entries.forEach { r ->
                Text(
                    r.label, if (range == r) c.onAccent else c.textSecondary, 11,
                    Modifier.background(if (range == r) c.accent else c.surfaceAlt, RoundedCornerShape(6.dp))
                        .kitClickable { range = r; zoom = 1f; open = null; probe = null; scope.launch { scroll.scrollTo(0) } }
                        .padding(horizontal = 6.dp, vertical = 3.dp),
                    if (range == r) FontWeight.Medium else FontWeight.Normal,
                )
            }
            Spacer(Modifier.weight(1f))
            Text(
                (if (zoom % 1f == 0f) zoom.toInt().toString() else ((zoom * 10).toInt() / 10f).toString()) + "×", c.text, 11,
                Modifier.background(c.surfaceAlt, RoundedCornerShape(6.dp)).kitClickable { zoom = zoomStep(zoom); open = null }.padding(horizontal = 8.dp, vertical = 3.dp),
            )
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val d = LocalDensity.current
            val visible = with(d) { (maxWidth - NAME_W).toPx() }
            val width = visible * zoom
            val rowPx = with(d) { ROW_H.toPx() }
            val rulerPx = with(d) { RULER_H.toPx() }
            val blocks = lanes.map { clusters(it, period, width, MERGE_GAP_PX * d.density) }
            SideEffect { chartW = width; gapPx = MERGE_GAP_PX * d.density }
            LaunchedEffect(preset) {
                preset.probe?.let { (f, row) -> probe = Offset(f * width, rulerPx + rowPx * row + rowPx / 2) }
                preset.open?.let { (row, i) -> blocks.getOrNull(row)?.getOrNull(i)?.let { open = row to it.a } }
                if (zoom > 1f && preset.probe != null) scroll.scrollTo((preset.probe.first * width - visible / 2).toInt())
            }
            Row {
                Column(Modifier.width(NAME_W)) {
                    Box(Modifier.height(RULER_H), contentAlignment = Alignment.BottomStart) { Text("成员 (北京时间)", c.textSecondary, 9, maxLines = 1) }
                    rows.forEachIndexed { i, r ->
                        val on = probe?.let { floor((it.y - rulerPx) / rowPx).toInt() } == i
                        Row(Modifier.height(ROW_H).fillMaxWidth().background(if (on) c.surfaceAlt else c.surface.copy(alpha = 0f)).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Dot(stateColor(r.state).copy(alpha = alpha))
                            Spacer(Modifier.width(5.dp))
                            Text(r.label + if (r.agent.isNotEmpty() && r.agent != "main") " · ${r.agent}" else "", (if (r.state == "working") c.success else c.text).copy(alpha = alpha), 12, Modifier.weight(1f), FontWeight.Medium, maxLines = 1)
                            if (r.attention > 0) Text("${r.attention}", c.danger, 10)
                        }
                    }
                }
                Box(Modifier.weight(1f).horizontalScroll(scroll, enabled = false)) {
                    val tm = rememberTextMeasurer()
                    val small = TextStyle(fontSize = 10.sp, color = c.textSecondary)
                    val heightDp = RULER_H + ROW_H * rows.size
                    Canvas(
                        Modifier.width(with(d) { width.toDp() }).height(heightDp)
                            .pointerInput(rows.size, width) {
                                // 刻度尺横拖平移; 两指缩放 (以两指中点为锚); 轨道上横拖读值, 轻点块看明细, 点空白收起
                                awaitEachGesture {
                                    val first = awaitFirstDown(requireUnconsumed = false)
                                    val onRuler = first.position.y < rulerPx
                                    var moved = false
                                    var scrub = false
                                    var pinch0 = 0f
                                    var zoom0 = zoom
                                    var down = true
                                    while (down) {
                                        val e = awaitPointerEvent(PointerEventPass.Main)
                                        val ps = e.changes.filter { it.pressed }
                                        down = ps.isNotEmpty()
                                        if (!down) continue
                                        if (ps.size >= 2) {
                                            val dist = hypot(ps[0].position.x - ps[1].position.x, ps[0].position.y - ps[1].position.y)
                                            if (pinch0 == 0f) { pinch0 = dist; zoom0 = zoom; probe = null }
                                            val mid = (ps[0].position.x + ps[1].position.x) / 2 - scroll.value
                                            val z = clampZoom(zoom0 * dist / pinch0)
                                            val target = anchoredScroll(scroll.value.toFloat(), visible, zoom, z, (mid / visible).coerceIn(0f, 1f))
                                            zoom = z
                                            scope.launch { scroll.scrollTo(target.toInt()) }
                                            moved = true
                                            e.changes.forEach { it.consume() }
                                            continue
                                        }
                                        val ch = ps[0]
                                        val dx = ch.position.x - first.position.x
                                        if (!moved && abs(dx) > viewConfiguration.touchSlop && abs(dx) > abs(ch.position.y - first.position.y)) { moved = true; scrub = !onRuler }
                                        if (moved && onRuler) { scope.launch { scroll.scrollBy(-ch.positionChange().x) }; ch.consume() }
                                        if (scrub) { probe = Offset(ch.position.x.coerceIn(0f, width), ch.position.y); open = null; ch.consume() }
                                    }
                                    if (!moved) {
                                        val row = floor((first.position.y - rulerPx) / rowPx).toInt()
                                        val hit = blocks.getOrNull(row)?.firstOrNull { b ->
                                            val l = fracOf(period, b.a) * width
                                            first.position.x in (l - 6f)..(maxOf(l + 3 * d.density, fracOf(period, b.b) * width) + 6f)
                                        }
                                        probe = null
                                        open = if (hit != null && open != row to hit.a) row to hit.a else null
                                    }
                                }
                            },
                    ) {
                        val tickList = ticks(period, width, d.density)
                        val badge = 40 * density
                        val left = scroll.value.toFloat()
                        val right = left + visible
                        var drawnTo = Float.NEGATIVE_INFINITY
                        tickList.forEach { t ->
                            val x = t.f * width
                            drawRect(c.border.copy(alpha = 0.5f), Offset(x, rulerPx), Size(1f, size.height - rulerPx))
                            if (x < left || x > right) return@forEach
                            val lay = tm.measure(t.label, small)
                            val lx = (x - lay.size.width / 2f).coerceIn(left, maxOf(left, right - lay.size.width))
                            val nowX = fracOf(period, now) * width
                            val clearOf = { x0: Float, half: Float -> lx + lay.size.width < x0 - half || lx > x0 + half }
                            if (lx > drawnTo + 4f && (probe == null || clearOf(probe!!.x, badge / 2)) && (nowX !in 0f..width || clearOf(nowX, badge / 2))) {
                                drawText(lay, topLeft = Offset(lx, 2f))
                                drawnTo = lx + lay.size.width
                            }
                        }
                        drawRect(c.border, Offset(0f, rulerPx - 1f), Size(width, 1f))
                        val bar = BAR_H.toPx()
                        rows.forEachIndexed { i, r ->
                            val top = rulerPx + rowPx * i
                            val on = probe?.let { floor((it.y - rulerPx) / rowPx).toInt() } == i
                            if (on) drawRect(c.surfaceAlt, Offset(0f, top), Size(width, rowPx))
                            drawRect(c.border.copy(alpha = 0.5f), Offset(0f, top + rowPx / 2), Size(width, 1f))
                            blocks[i].forEach { b ->
                                val l = fracOf(period, b.a) * width
                                val w = maxOf(3 * density, fracOf(period, b.b) * width - l)
                                val live = r.running && b.b >= now - 1000
                                val picked = open == i to b.a
                                drawRoundRect((if (live) c.success else c.info).copy(alpha = alpha), Offset(l, top + (rowPx - bar) / 2), Size(w, bar), CornerRadius(3 * density))
                                if (picked) drawRoundRect(c.text, Offset(l - 1, top + (rowPx - bar) / 2 - 1), Size(w + 2, bar + 2), CornerRadius(3 * density), style = androidx.compose.ui.graphics.drawscope.Stroke(1.5f))
                            }
                        }
                        val nf = fracOf(period, now)
                        if (nf in 0f..1f) {
                            if (range == BotRange.H3 || range == BotRange.H6) drawRect(c.surfaceAlt.copy(alpha = 0.35f), Offset(nf * width, rulerPx), Size(width - nf * width, size.height - rulerPx))
                            drawRect(c.warning, Offset(nf * width - 1, rulerPx - 4 * density), Size(2 * density, size.height - rulerPx + 4 * density))
                            if (probe?.let { abs(it.x - nf * width) < 60 * density } != true) {
                                val nl = tm.measure(bjHHmm(now), TextStyle(fontSize = 10.sp, color = c.warning))
                                val nx = (nf * width - nl.size.width / 2f).coerceIn(0f, width - nl.size.width - 6)
                                drawRoundRect(c.surface, Offset(nx - 3, 1f), Size(nl.size.width + 6f, nl.size.height + 2f), CornerRadius(3 * density))
                                drawRoundRect(c.warning, Offset(nx - 3, 1f), Size(nl.size.width + 6f, nl.size.height + 2f), CornerRadius(3 * density), style = androidx.compose.ui.graphics.drawscope.Stroke(1f))
                                drawText(nl, topLeft = Offset(nx, 2f))
                            }
                        }
                        probe?.let { p ->
                            drawLine(c.text, Offset(p.x, 0f), Offset(p.x, size.height), 1.5f, pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(4 * density, 3 * density)))
                            val t = timeAt(period, p.x / width)
                            val lay = tm.measure(probeLabel(t, now), TextStyle(fontSize = 10.sp, color = c.background, fontWeight = FontWeight.Medium))
                            val lx = (p.x - lay.size.width / 2f).coerceIn(scroll.value + 4f, scroll.value + visible - lay.size.width - 4f)
                            drawRoundRect(c.text, Offset(lx - 4, 1f), Size(lay.size.width + 8f, lay.size.height + 2f), CornerRadius(3 * density))
                            drawText(lay, topLeft = Offset(lx, 2f))
                            val row = floor((p.y - rulerPx) / rowPx).toInt()
                            rows.getOrNull(row)?.let { r ->
                                val hit = partAt(lanes[row], t)
                                val text = r.label + " · " + if (hit != null) "在干活 ${bjHHmm(hit.a)}–${bjHHmm(hit.b)}" else "空闲"
                                val tl = tm.measure(text, TextStyle(fontSize = 11.sp, color = c.text))
                                val bw = tl.size.width + 8f
                                val bx = (if (p.x > width / 2) p.x - bw - 6 else p.x + 6).coerceIn(scroll.value.toFloat(), maxOf(scroll.value.toFloat(), scroll.value + visible - bw))
                                val by = (rulerPx + rowPx * row - tl.size.height - 2).coerceAtLeast(rulerPx)
                                drawRoundRect(c.popover, Offset(bx, by), Size(bw, tl.size.height + 4f), CornerRadius(4 * density))
                                drawRoundRect(c.border, Offset(bx, by), Size(tl.size.width + 8f, tl.size.height + 4f), CornerRadius(4 * density), style = androidx.compose.ui.graphics.drawscope.Stroke(1f))
                                drawText(tl, topLeft = Offset(bx + 4, by + 2))
                            }
                        }
                    }
                }
            }
        }
        Text("${bjHHmm(period.from)} – ${if (range == BotRange.DAY) "24:00" else bjHHmm(period.to)} 北京时间 · 横拖读值 · 点块看明细 · 双指缩放, 拖刻度尺平移", c.textSecondary, 10)
        open?.let { (row, a) ->
            val r = rows.getOrNull(row)
            val cl = r?.let { clusters(lanes[row], period, chartW, gapPx).firstOrNull { it.a == a } }
            if (r != null && cl != null) ClusterDetail(r, cl) { open = null }
        }
    }
}

@Composable
private fun ClusterDetail(r: BotRow, cl: TlCluster, onClose: () -> Unit) {
    val c = Aioa.colors
    var all by remember(cl.a) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().background(c.surfaceAlt, RoundedCornerShape(8.dp)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Dot(stateColor(r.state))
            Spacer(Modifier.width(6.dp))
            Text(r.label, c.text, 13, Modifier.weight(1f), FontWeight.Medium, maxLines = 1)
            Text("关闭", c.textSecondary, 11, Modifier.kitClickable(onClick = onClose).padding(4.dp))
        }
        if (r.step.isNotEmpty()) Text("第 ${r.step} 步" + if (r.stepTitle.isNotEmpty()) " · ${r.stepTitle}" else "", c.textSecondary, 11, maxLines = 1)
        Text("${bjHHmm(cl.a)} → ${bjHHmm(cl.b)} · 有效 ${span(effective(cl.parts))}" + if (cl.parts.size > 1) " · 合并 ${cl.parts.size} 段" else "", c.text, 12)
        (if (all) cl.parts else cl.parts.take(6)).forEach { p -> Text("${bjHHmm(p.a)} → ${bjHHmm(p.b)} · ${span(p.b - p.a)}", c.textSecondary, 11) }
        if (cl.parts.size > 6) Text(if (all) "收起" else "查看全部 ${cl.parts.size} 段", c.info, 11, Modifier.kitClickable { all = !all })
    }
}

@Composable
internal fun stateColor(state: String) = when (state) { "working" -> Aioa.colors.success; "idle" -> Aioa.colors.warning; else -> Aioa.colors.textSecondary }
