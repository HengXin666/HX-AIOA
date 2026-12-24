package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

// 依赖流的关系图看法 (#1254, 同 Web kit/flow-graph.tsx, 照 NextTodo docs/ui/graph.md): 手机从上到下, 排法 FlowGraphLayout (同协议 flow-graph.ts),
// 节点宽按最宽一层自适应; 单指拖动平移, 双指捏合缩放 (0.35 到 2.5); 右下 "连线" 依次点前置与后续, 成环拒绝并列出环; 点线删除 (调用方确认)
private const val K_MIN = 0.35f
private const val K_MAX = 2.5f
private const val K_START = 0.8f
private const val DIM = 0.28f
private const val EDGE_DIM = 0.2f
private val CANVAS_H = 600.dp
private val PAD = 24.dp
private val DOT_GAP = 22.dp
private val NODE_R = 14.dp
private val EDGE_HIT = 14.dp
private const val SAMPLES = 16
private const val NODE_SP = 14
private const val SUB_SP = 12
private const val TIP_SP = 13

/** 竖直出, 竖直进的三次曲线上第 t 处 (控制点在两点中线上)。 */
private fun bez(a: Pair<Double, Double>, b: Pair<Double, Double>, t: Float): Offset {
    val my = (a.second + b.second) / 2
    val u = 1 - t
    val x = u * u * u * a.first + 3 * u * u * t * a.first + 3 * u * t * t * b.first + t * t * t * b.first
    val y = u * u * u * a.second + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * b.second
    return Offset(x.toFloat(), y.toFloat())
}

private fun quote(items: List<FlowItem>, id: String) = "“${items.firstOrNull { it.id == id }?.title ?: id}”"

@Composable
internal fun KitFlowGraph(items: List<FlowItem>, flash: Set<String>, onLink: ((String, String) -> Unit)?, onUnlink: ((DepEdge) -> Unit)?, onUndoLink: ((DepEdge) -> Unit)? = null) {
    val c = Aioa.colors
    val fc = flowColors()
    val den = LocalDensity.current.density
    var done by rememberSaveable { mutableStateOf(false) }
    val shown = remember(items, done) { if (done) items else items.filter { it.state !in FlowLayout.ENDED } }
    val edges = remember(shown) { FlowLayout.edges(shown, true) }
    var k by remember { mutableStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    var sel by remember { mutableStateOf<String?>(null) }
    var linking by remember { mutableStateOf(false) }
    var pre by remember { mutableStateOf<String?>(null) }
    val hl = sel?.takeIf { s -> !linking && shown.any { it.id == s } }
    val lit = hl?.let { FlowGraphLayout.lit(edges, it) }
    val near = if (hl == null || lit == null) null else lit.flatMap { it.split(">") }.toSet() + hl
    val latest by rememberUpdatedState(Triple(k, pan, linking))
    fun tapNode(id: String) {
        if (!linking) { sel = if (sel == id) null else id; return }
        val p = pre
        if (p == null) { pre = id; return }
        // 再点前置是点错了, 取消选择
        if (p == id) { pre = null; return }
        val ring = FlowLayout.cycle(items, p, id)
        if (ring != null) kitToast("添加该依赖将形成循环: ${(listOf(p) + ring).joinToString(" → ") { quote(items, it) }}", error = true)
        else {
            onLink?.invoke(p, id)
            val e = DepEdge(p, id)
            kitToast("已将${quote(items, id)}排在${quote(items, p)}之后", undo = onUndoLink?.let { f -> { f(e) } })
        }
        pre = null
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.padding(horizontal = 16.dp)) {
            Chip("显示已完成", done, if (done) "check" else null) { done = !done }
        }
        BoxWithConstraints(Modifier.fillMaxWidth().height(CANVAS_H).clipToBounds()) {
            val wPx = constraints.maxWidth.toFloat()
            val hPx = constraints.maxHeight.toFloat()
            val nodeW = FlowGraphLayout.phoneWidth(maxWidth.value.toDouble(), FlowGraphLayout.widest(shown, edges))
            val g = remember(shown.map { it.id }, edges, nodeW) { FlowGraphLayout.graph(shown, edges, FlowGraphLayout.PHONE.copy(w = nodeW)) }
            // 第一屏: 原大, 缩到 0.8 能放下就缩; 放得下居中, 放不下从第一层开始
            LaunchedEffect(g.width, g.height, wPx) {
                val m = PAD.value * den
                val gw = g.width.toFloat() * den
                val gh = g.height.toFloat() * den
                val fit = max(K_START, min(1f, min((wPx - 2 * m) / gw, (hPx - 2 * m) / gh)))
                k = fit
                fun at(room: Float, size: Float) = if (size * fit + 2 * m <= room) (room - size * fit) / 2 else m
                pan = Offset(at(wPx, gw), at(hPx, gh))
            }
            Canvas(Modifier.fillMaxSize()) {
                val step = DOT_GAP.toPx() * k
                val ox = ((pan.x % step) + step) % step
                val oy = ((pan.y % step) + step) % step
                var y = oy
                while (y < size.height) { var x = ox; while (x < size.width) { drawCircle(fc.outline.copy(alpha = 0.45f), 1.1.dp.toPx(), Offset(x, y)); x += step }; y += step }
            }
            Box(
                Modifier.fillMaxSize()
                    .pointerInput(Unit) { detectTransformGestures { centroid, p, zoom, _ -> val (k0, pan0) = latest.let { it.first to it.second }; val k1 = (k0 * zoom).coerceIn(K_MIN, K_MAX); pan = centroid - (centroid - pan0) * (k1 / k0) + p; k = k1 } }
                    .pointerInput(g, onUnlink) {
                        detectTapGestures { at ->
                            val (k0, pan0, link) = latest
                            val q = (at - pan0) / (k0 * den)
                            val hit = g.nodes.firstOrNull { q.x >= it.x && q.x <= it.x + it.w && q.y >= it.y && q.y <= it.y + it.h }
                            if (hit != null) return@detectTapGestures tapNode(hit.id)
                            val line = if (link || onUnlink == null) null else g.edges.firstOrNull { e -> e.pts.zipWithNext().any { (a, b) -> (0..SAMPLES).any { i -> bez(a, b, i / SAMPLES.toFloat()).let { p -> hypot(p.x - q.x, p.y - q.y) < EDGE_HIT.value / k0 } } } }
                            if (line != null) onUnlink?.invoke(DepEdge(line.from, line.to)) else sel = null
                        }
                    },
            ) {
                Box(Modifier.size(g.width.toFloat().dp, g.height.toFloat().dp).graphicsLayer { transformOrigin = TransformOrigin(0f, 0f); scaleX = k; scaleY = k; translationX = pan.x; translationY = pan.y }) {
                    Canvas(Modifier.fillMaxSize()) {
                        for (e in g.edges) {
                            val on = lit?.contains("${e.from}>${e.to}") == true
                            val path = Path()
                            e.pts.forEachIndexed { i, (x, y) ->
                                val px = x.toFloat().dp.toPx()
                                val py = y.toFloat().dp.toPx()
                                if (i == 0) path.moveTo(px, py) else {
                                    val (ax, ay) = e.pts[i - 1]
                                    if (ax == x) path.lineTo(px, py) else {
                                        val my = ((ay + y) / 2).toFloat().dp.toPx()
                                        path.cubicTo(ax.toFloat().dp.toPx(), my, px, my, px, py)
                                    }
                                }
                            }
                            val col = (if (on) fc.accent else fc.outline).copy(alpha = if (lit != null && !on) EDGE_DIM else if (on) 1f else 0.7f)
                            val w = (if (on) 2.2f else 1.6f).dp.toPx()
                            drawPath(path, col, style = Stroke(w))
                            val (ex, ey) = e.pts.last()
                            val tip = Offset(ex.toFloat().dp.toPx(), ey.toFloat().dp.toPx())
                            val s = 5.dp.toPx()
                            drawLine(col, tip, tip + Offset(-s * 0.8f, -s), w, StrokeCap.Round)
                            drawLine(col, tip, tip + Offset(s * 0.8f, -s), w, StrokeCap.Round)
                        }
                    }
                    for (n in g.nodes) {
                        val it = shown.first { x -> x.id == n.id }
                        val ended = it.state in FlowLayout.ENDED
                        val ready = it.state == "next" && it.place == null
                        val shape = RoundedCornerShape(NODE_R)
                        val fill = when { ready || n.id in flash -> fc.soft; ended -> c.surfaceAlt; else -> c.surface }
                        val edge = when { hl == n.id || pre == n.id -> fc.accent; ready || ended -> fill; it.place != null -> fc.outline; else -> c.border }
                        // 次行只放一样 (NextTodo: 可做时间 > 截止 > 等 N 项), 服务端给的第一样
                        val meta = it.meta?.split(" · ")?.firstOrNull()
                        Column(
                            Modifier.offset(n.x.toFloat().dp, n.y.toFloat().dp).size(n.w.toFloat().dp, n.h.toFloat().dp)
                                .alpha(if (near != null && n.id !in near) DIM else if (it.place != null) 0.75f else 1f)
                                .clip(shape).background(fill).border(if (hl == n.id || pre == n.id) 2.dp else 1.dp, edge, shape).padding(horizontal = 10.dp),
                            verticalArrangement = Arrangement.Center,
                        ) {
                            Text(it.title, if (ended) c.textSecondary else c.text, NODE_SP, weight = FontWeight.Medium)
                            FlowMetaLine(it.copy(meta = meta), SUB_SP, unlocks = false)
                        }
                    }
                }
            }
            val tip = when { !linking -> null; pre == null -> "请先点选前置事项"; else -> "请点选后续事项, 该事项将排在${quote(items, pre!!)}之后" }
            if (tip != null) {
                Box(Modifier.align(Alignment.TopCenter).padding(top = 8.dp, start = 16.dp, end = 16.dp).clip(RoundedCornerShape(20.dp)).background(c.text).padding(horizontal = 16.dp, vertical = 10.dp)) {
                    Text(tip, c.background, TIP_SP)
                }
            }
            if (shown.isEmpty()) Box(Modifier.align(Alignment.Center)) { KitQuiet("没有未完成的事项") }
            if (onLink != null) {
                Box(Modifier.align(Alignment.BottomEnd).padding(16.dp).widthIn(min = 96.dp)) {
                    HxButton(if (linking) "完成" else "连线", { linking = !linking; pre = null; sel = null }, variant = if (linking) HxButtonVariant.Default else HxButtonVariant.Secondary, icon = if (linking) "check" else "link")
                }
            }
        }
    }
}
