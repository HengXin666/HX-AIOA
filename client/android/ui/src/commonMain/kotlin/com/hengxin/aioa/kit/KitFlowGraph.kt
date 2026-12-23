package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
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

// 依赖流的关系图看法 (#1104, 同 Web kit/flow-graph.tsx, 照 NextTodo docs/ui/graph.md): 手机从上到下分层, 网点画布随平移缩放;
// 单指拖动平移, 双指捏合缩放 (0.35 到 2.5); 点 "连线" 依次点前置与后续, 连出环当场拒绝并列出环; 点连线删除 (调用方确认)
private const val K_MIN = 0.35f
private const val K_MAX = 2.5f
private const val DIM = 0.28f
private val CANVAS_H = 460.dp
private val MARGIN = 24.dp
private val DOT_GAP = 20.dp
private val NODE_R = 14.dp
private val EDGE_HIT = 14.dp
private const val SAMPLES = 16
private const val NODE_SP = 14
private const val SUB_SP = 12
private const val TIP_SP = 13

private fun bez(a: Pair<Double, Double>, b: Pair<Double, Double>, t: Float): Offset {
    val my = (a.second + b.second) / 2
    val u = 1 - t
    val x = u * u * u * a.first + 3 * u * u * t * a.first + 3 * u * t * t * b.first + t * t * t * b.first
    val y = u * u * u * a.second + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * b.second
    return Offset(x.toFloat(), y.toFloat())
}

private fun titleOf(items: List<FlowItem>, id: String) = items.firstOrNull { it.id == id }?.title ?: id

@Composable
internal fun KitFlowGraph(items: List<FlowItem>, flash: Set<String>, onLink: ((String, String) -> Unit)?, onUnlink: ((DepEdge) -> Unit)?) {
    val c = Aioa.colors
    val fc = flowColors()
    val den = LocalDensity.current.density
    val edges = remember(items) { FlowLayout.edges(items, true) }
    val g = remember(items, edges) { FlowLayout.graph(items, edges, FlowLayout.PHONE) }
    var k by remember { mutableStateOf(1f) }
    var pan by remember { mutableStateOf(Offset.Zero) }
    var sel by remember { mutableStateOf<String?>(null) }
    var linking by remember { mutableStateOf(false) }
    var pre by remember { mutableStateOf<String?>(null) }
    val chain = if (sel != null && !linking) FlowLayout.chain(edges, sel!!) else null
    val latest by rememberUpdatedState(Triple(k, pan, linking))
    fun tapNode(id: String) {
        if (!linking) { sel = if (sel == id) null else id; return }
        val p = pre
        if (p == null) { pre = id; return }
        if (p == id) { pre = null; return }
        val ring = FlowLayout.cycle(items, p, id)
        if (ring != null) kitToast("会连成环: ${(ring + ring.first()).joinToString(" → ") { titleOf(items, it) }}", error = true) else onLink?.invoke(p, id)
        pre = null
    }
    Column(Modifier.fillMaxWidth()) {
        val tip = when { !linking -> "拖动平移, 双指缩放; 点事项亮出前后链"; pre == null -> "选择前置事项"; else -> "选择后续事项 (前置: ${titleOf(items, pre!!)}), 再点它取消" }
        Text(tip, c.textSecondary, TIP_SP, Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
        BoxWithConstraints(Modifier.fillMaxWidth().height(CANVAS_H).clip(RoundedCornerShape(NODE_R)).background(c.background).border(1.dp, c.border, RoundedCornerShape(NODE_R))) {
            val wPx = constraints.maxWidth.toFloat()
            val hPx = constraints.maxHeight.toFloat()
            LaunchedEffect(g.width, g.height, wPx) {
                val m = MARGIN.value * den
                val fit = min(1f, min((wPx - 2 * m) / (g.width.toFloat() * den), (hPx - 2 * m) / (g.height.toFloat() * den))).coerceIn(K_MIN, K_MAX)
                k = fit
                pan = Offset((wPx - g.width.toFloat() * den * fit) / 2, max(m, (hPx - g.height.toFloat() * den * fit) / 2))
            }
            Canvas(Modifier.fillMaxSize()) {
                val step = DOT_GAP.toPx() * k
                val ox = ((pan.x % step) + step) % step
                val oy = ((pan.y % step) + step) % step
                var y = oy
                while (y < size.height) { var x = ox; while (x < size.width) { drawCircle(fc.outline.copy(alpha = 0.35f), 1.dp.toPx(), Offset(x, y)); x += step }; y += step }
            }
            Box(
                Modifier.fillMaxSize()
                    .pointerInput(Unit) { detectTransformGestures { centroid, p, zoom, _ -> val (k0, pan0) = latest.let { it.first to it.second }; val k1 = (k0 * zoom).coerceIn(K_MIN, K_MAX); pan = centroid - (centroid - pan0) * (k1 / k0) + p; k = k1 } }
                    .pointerInput(items, onUnlink) {
                        detectTapGestures { at ->
                            val (k0, pan0, link) = latest
                            val q = (at - pan0) / (k0 * den)
                            val hit = g.nodes.firstOrNull { q.x >= it.x && q.x <= it.x + it.w && q.y >= it.y && q.y <= it.y + it.h }
                            if (hit != null) return@detectTapGestures tapNode(hit.id)
                            val near = if (link || onUnlink == null) null else g.edges.firstOrNull { e -> e.pts.zipWithNext().any { (a, b) -> (0..SAMPLES).any { i -> bez(a, b, i / SAMPLES.toFloat()).let { p -> hypot(p.x - q.x, p.y - q.y) < EDGE_HIT.value / k0 } } } }
                            if (near != null) onUnlink?.invoke(DepEdge(near.from, near.to)) else sel = null
                        }
                    },
            ) {
                Box(Modifier.size(g.width.dp, g.height.dp).graphicsLayer { transformOrigin = TransformOrigin(0f, 0f); scaleX = k; scaleY = k; translationX = pan.x; translationY = pan.y }) {
                    Canvas(Modifier.fillMaxSize()) {
                        for (e in g.edges) {
                            val on = chain != null && e.from in chain && e.to in chain
                            val path = Path()
                            e.pts.forEachIndexed { i, (x, y) ->
                                val px = x.toFloat().dp.toPx()
                                val py = y.toFloat().dp.toPx()
                                if (i == 0) path.moveTo(px, py) else {
                                    val (ax, ay) = e.pts[i - 1]
                                    val my = ((ay + y) / 2).toFloat().dp.toPx()
                                    path.cubicTo(ax.toFloat().dp.toPx(), my, px, my, px, py)
                                }
                            }
                            val col = if (on) fc.accent else fc.outline
                            val a = if (chain != null && !on) DIM else 1f
                            drawPath(path, col.copy(alpha = a), style = Stroke((if (on) 2.5f else 1.5f).dp.toPx()))
                            val (ex, ey) = e.pts.last()
                            val tip = Offset(ex.toFloat().dp.toPx(), ey.toFloat().dp.toPx())
                            val s = 5.dp.toPx()
                            drawLine(col.copy(alpha = a), tip, tip + Offset(-s * 0.8f, -s), 1.5.dp.toPx())
                            drawLine(col.copy(alpha = a), tip, tip + Offset(s * 0.8f, -s), 1.5.dp.toPx())
                        }
                    }
                    for (n in g.nodes) {
                        val it = items.first { x -> x.id == n.id }
                        val ended = it.state in FlowLayout.ENDED
                        val shape = RoundedCornerShape(NODE_R)
                        val fill = when { it.state == "next" || n.id in flash -> fc.soft; ended -> c.surfaceAlt; else -> c.surface }
                        val picked = sel == n.id || pre == n.id
                        val edge = when { picked -> fc.accent; it.state == "next" || ended -> fill; else -> c.border }
                        Column(
                            Modifier.offset(n.x.toFloat().dp, n.y.toFloat().dp).size(n.w.toFloat().dp, n.h.toFloat().dp)
                                .alpha(if (chain != null && n.id !in chain) DIM else if (it.place != null) 0.6f else 1f)
                                .clip(shape).background(fill).border(if (picked) 2.dp else 1.dp, edge, shape).padding(horizontal = 12.dp),
                            verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                        ) {
                            Text(it.title, if (ended) c.textSecondary else c.text, NODE_SP, weight = FontWeight.Medium)
                            FlowMetaLine(it, SUB_SP, unlocks = false)
                        }
                    }
                }
            }
            if (onLink != null) {
                Box(Modifier.align(Alignment.BottomEnd).padding(12.dp)) {
                    PillButton(if (linking) "完成" else "连线", if (linking) ButtonStyle.Primary else ButtonStyle.Plain) { linking = !linking; pre = null; sel = null }
                }
            }
        }
    }
}
