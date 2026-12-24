package com.hengxin.aioa.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlinx.coroutines.delay

// 依赖流 (#1104, 与 Web kit/flow.tsx 同名同义, 照 NextTodo docs/ui.md 轨道与 docs/ui/graph.md): 列表看法左侧轨道画依赖, 关系图看法见 KitFlowGraph.kt
// "可做" 用成功色 (NextTodo 主色翡翠绿只表示可做), 等待中用轨道色虚线圈, 颜色只表示状态
private val LANE = 24.dp
private val RAIL_PAD = 16.dp
private val DOT_R = 11.dp
private val ROW_MIN = 64.dp
private const val HOT_ALPHA = 0.65f
private const val TITLE_SP = 16
private const val META_SP = 13
private const val HEAD_SP = 13
private const val FLASH_MS = 1600L
// 闪烁底色淡出的时长, 比整段闪烁短, 留出停顿
private const val FLASH_FADE_MS = 700

/** 可做, 轨道, 可做的淡底 (primary-container), 次要线色。 */
internal data class FlowColors(val accent: Color, val rail: Color, val soft: Color, val outline: Color)

@Composable
internal fun flowColors(): FlowColors {
    val c = Aioa.colors
    return FlowColors(c.success, lerp(c.border, c.textSecondary, 0.45f), lerp(c.surface, c.success, 0.2f), c.textSecondary)
}

/** 可做圈的颜色 (#1160): ring 给了换色 (待办表示优先级), 默认可做绿。 */
internal fun ringColor(ring: String?, fc: FlowColors, c: AioaColors): Color = when (ring) {
    "danger" -> c.danger
    "warning" -> c.warning
    "primary" -> c.accent
    "muted" -> fc.outline
    else -> fc.accent
}

internal fun metaColor(tone: String?, c: AioaColors): Color = when (tone) {
    "danger" -> c.danger
    "warning" -> c.warningText
    "primary", "success" -> c.successText
    else -> c.textSecondary
}

/** 状态圈: 可做实线圈, 等待虚线圈, 已完成实心对勾, 已放弃灰实心叉, 暂停圈加暂停符。 */
internal fun DrawScope.flowDot(state: String, center: Offset, r: Float, fc: FlowColors, card: Color, ring: Color = fc.accent) {
    val w = 2.dp.toPx()
    val s = r * 0.45f
    when (state) {
        "next" -> { drawCircle(card, r - w / 2, center); drawCircle(ring, r - w / 2, center, style = Stroke(w)) }
        "wait" -> { drawCircle(card, r - w / 2, center); drawCircle(fc.rail, r - w / 2, center, style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.2f * density, 3f * density)))) }
        "done" -> {
            drawCircle(fc.accent, r, center)
            val p = Path().apply { moveTo(center.x - s, center.y); relativeLineTo(s * 0.75f, s * 0.75f); relativeLineTo(s * 1.3f, -s * 1.4f) }
            drawPath(p, card, style = Stroke(w, cap = androidx.compose.ui.graphics.StrokeCap.Round))
        }
        "drop" -> {
            drawCircle(fc.outline, r, center)
            drawLine(card, Offset(center.x - s * 0.8f, center.y - s * 0.8f), Offset(center.x + s * 0.8f, center.y + s * 0.8f), w)
            drawLine(card, Offset(center.x + s * 0.8f, center.y - s * 0.8f), Offset(center.x - s * 0.8f, center.y + s * 0.8f), w)
        }
        else -> {
            drawCircle(fc.rail, r - w / 2, center, style = Stroke(w))
            drawLine(fc.outline, Offset(center.x - s * 0.45f, center.y - s * 0.7f), Offset(center.x - s * 0.45f, center.y + s * 0.7f), w)
            drawLine(fc.outline, Offset(center.x + s * 0.45f, center.y - s * 0.7f), Offset(center.x + s * 0.45f, center.y + s * 0.7f), w)
        }
    }
}

/** 次行: meta 按 tone 上色, 可做的另写 "解锁 N 项" (主色)。 */
@Composable
internal fun FlowMetaLine(it: FlowItem, sizeSp: Int = META_SP, unlocks: Boolean = true) {
    val c = Aioa.colors
    if (it.meta == null && (!unlocks || it.unlocks == 0)) return
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        it.meta?.let { m -> Text(m, metaColor(it.tone, c), sizeSp, Modifier.weight(1f, fill = false)) }
        if (unlocks && it.unlocks > 0) Text("↳ 解锁 ${it.unlocks} 项", c.successText, sizeSp, weight = FontWeight.Medium)
    }
}

private fun DrawScope.segPath(g: FlowSeg, col: Int, h: Float, x0: Float, lane: Float): Path {
    val cy = h / 2
    val xl = x0 + g.lane * lane
    val xc = x0 + col * lane
    return Path().apply {
        when (g.k) {
            "pass" -> { moveTo(xl, 0f); lineTo(xl, h) }
            "in" -> { moveTo(xl, 0f); if (g.lane == col) lineTo(xc, cy) else cubicTo(xl, cy * 0.75f, xc, cy * 0.35f, xc, cy) }
            else -> { moveTo(xc, cy); if (g.lane == col) lineTo(xc, h) else cubicTo(xc, cy + (h - cy) * 0.65f, xl, cy + (h - cy) * 0.25f, xl, h) }
        }
    }
}

@Composable
private fun FlowRow(it: FlowItem, rail: FlowRailRow, cols: Int, last: Boolean, flash: Boolean, onCheck: ((String) -> Unit)?, checkLabel: String, onOpen: ((String) -> Unit)?, ring: String?) {
    val c = Aioa.colors
    val fc = flowColors()
    val bg by animateColorAsState(if (flash) fc.soft else c.surface.copy(alpha = 0f), tween(FLASH_FADE_MS), label = "flash")
    val quiet = it.state == "wait" || it.state == "hold"
    val ended = it.state in FlowLayout.ENDED
    val railW = RAIL_PAD * 2 + DOT_R * 2 + LANE * (cols - 1).coerceAtLeast(0)
    Row(
        Modifier.fillMaxWidth().heightIn(min = ROW_MIN).background(bg).drawBehind {
            val x0 = (RAIL_PAD + DOT_R).toPx()
            for (g in rail.segs) {
                val col = if (g.hot) fc.accent.copy(alpha = HOT_ALPHA) else fc.rail
                drawPath(segPath(g, rail.col, size.height, x0, LANE.toPx()), col, style = Stroke(2.dp.toPx()))
            }
            flowDot(it.state, Offset(x0 + rail.col * LANE.toPx(), size.height / 2), DOT_R.toPx(), fc, c.surface, ringColor(ring, fc, c))
        },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(railW).heightIn(min = ROW_MIN).then(if (onCheck != null) Modifier.pressable { onCheck(it.id) } else Modifier).semantics { contentDescription = "$checkLabel: ${it.title}" })
        Column(Modifier.weight(1f).then(if (onOpen != null) Modifier.pressable { onOpen(it.id) } else Modifier).padding(vertical = 10.dp).padding(end = 16.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(it.title, if (quiet || ended) c.textSecondary else c.text, TITLE_SP, maxLines = 2)
            FlowMetaLine(it)
        }
    }
    if (!last) Box(Modifier.fillMaxWidth().padding(start = railW).height(0.5.dp).background(c.border))
}

/** 轨道列表: 行序照给的顺序; 列数超过手机上限 3 时不画线, 顶上一行说明, 点了换关系图。 */
@Composable
internal fun FlowList(items: List<FlowItem>, flash: Set<String>, onCheck: ((String) -> Unit)?, checkLabel: String, onGraph: (() -> Unit)?, onOpen: ((String) -> Unit)? = null, ring: (String) -> String? = { null }) {
    val c = Aioa.colors
    val shown = remember(items) { items.filter { it.place == null } }
    val rail = remember(shown) { FlowLayout.rail(shown, FlowLayout.edges(shown, false)) }
    val flat = rail.cols > FlowLayout.RAIL_MAX_PHONE
    val rows = if (flat) rail.rows.map { it.copy(col = 0, segs = emptyList()) } else rail.rows
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(c.surface)) {
        if (flat) Text("依赖较多, 列表中不显示连线${if (onGraph != null) ", 点此看关系图" else ""}", c.textSecondary, META_SP, Modifier.fillMaxWidth().then(if (onGraph != null) Modifier.pressable(onGraph) else Modifier).padding(16.dp, 10.dp))
        shown.forEachIndexed { i, it -> FlowRow(it, rows[i], if (flat) 1 else rail.cols, i == shown.lastIndex, it.id in flash, onCheck, checkLabel, onOpen, ring(it.id)) }
    }
}

/** 刚变成可做或刚出现的事项 (第一次画不闪)。 */
internal fun freshlyNext(prev: Map<String, String>?, items: List<FlowItem>): Set<String> =
    if (prev == null) emptySet() else items.filter { it.state == "next" && prev[it.id] != "next" }.map { it.id }.toSet()

private val SHOWS = listOf("列表", "关系图")

/**
 * 依赖流: 标题行 (分组名 + 计数, 有关系图时右侧 列表 | 关系图 分段), 下面轨道列表或关系图; 完成, 连线, 删线交给调用方。
 * onUnlink 前要不要确认由调用方给 [unlinkConfirm] (标题, 说明, 动词)。
 */
@Composable
fun KitFlow(
    items: List<FlowItem>,
    modifier: Modifier = Modifier,
    title: String? = null,
    count: String? = null,
    graph: Boolean = false,
    show: String = "list",
    empty: String? = null,
    checkLabel: String = "完成",
    onCheck: ((String) -> Unit)? = null,
    onOpen: ((String) -> Unit)? = null,
    ring: (String) -> String? = { null },
    onLink: ((String, String) -> Unit)? = null,
    onUnlink: ((DepEdge) -> Unit)? = null,
    unlinkConfirm: Triple<String, String, String>? = null,
) {
    val c = Aioa.colors
    var mode by remember { mutableStateOf(if (graph && show == "graph") 1 else 0) }
    val prev = remember { mutableStateOf<Map<String, String>?>(null) }
    var flash by remember { mutableStateOf(emptySet<String>()) }
    var ask by remember { mutableStateOf<DepEdge?>(null) }
    LaunchedEffect(items) {
        val fresh = freshlyNext(prev.value, items)
        prev.value = items.associate { it.id to it.state }
        if (fresh.isEmpty()) return@LaunchedEffect
        flash = fresh
        delay(FLASH_MS)
        flash = emptySet()
    }
    val unlink: ((DepEdge) -> Unit)? = onUnlink?.let { f -> if (unlinkConfirm != null) { e: DepEdge -> ask = e } else f }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null || count != null || graph) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    title?.let { Text(it, c.textSecondary, HEAD_SP, weight = FontWeight.SemiBold) }
                    count?.let { Text(it, c.textSecondary, HEAD_SP) }
                }
                if (graph) KitSegment(SHOWS, SHOWS[mode], { it }, { mode = SHOWS.indexOf(it) })
            }
        }
        when {
            items.isEmpty() -> KitQuiet(empty ?: "还没有事项")
            mode == 1 -> KitFlowGraph(items, flash, onLink, unlink, onUnlink)
            else -> FlowList(items, flash, onCheck, checkLabel, if (graph) ({ mode = 1 }) else null, onOpen, ring)
        }
    }
    val e = ask ?: return
    val (t, d, a) = unlinkConfirm ?: return
    // 删线确认写明哪两项 (NextTodo: 删除后, 后续无需再等待前置完成)
    val from = items.firstOrNull { it.id == e.from }?.title
    val to = items.firstOrNull { it.id == e.to }?.title
    val desc = if (from != null && to != null) "删除后, “$to”无需再等待“$from”完成。" else d
    KitConfirm(true, t, onConfirm = { onUnlink?.invoke(e) }, onDismiss = { ask = null }, action = a, description = desc, danger = true)
}
