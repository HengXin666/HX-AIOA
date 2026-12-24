package com.hengxin.aioa.kit

import com.hengxin.hxui.DepBox
import com.hengxin.hxui.DepEdge
import com.hengxin.hxui.DepGraph
import com.hengxin.hxui.DepGraphOpt
import com.hengxin.hxui.DepPath
import com.hengxin.hxui.FlowItem
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// 依赖流关系图的排法 (#1254), 逐行照协议 protocol/src/v1/flow-graph.ts (NextTodo 的 ELK Layered 参数), 样例 protocol/fixtures/flow/layout.json 核对
object FlowGraphLayout {
    val DESK = DepGraphOpt(true, 184.0, 60.0, 64.0, 16.0)
    val PHONE = DepGraphOpt(false, 128.0, 60.0, 44.0, 12.0)
    private const val PHONE_W_MIN = 104.0
    private const val PHONE_W_MAX = 146.0
    private const val PHONE_SIDE = 48.0
    private const val GAP_EDGE = 10.0
    private const val SWEEPS = 8
    private const val ROUNDS = 6
    private const val DUMMY_WEIGHT = 8.0
    private val HOP_WEIGHT = doubleArrayOf(1.0, 2.0, 8.0)
    private const val FREE_WEIGHT = 0.01

    private data class Hop(val a: String, val b: String, val e: Int)
    private class Block(val w: Double, val wt: Double, val n: Int)

    private fun round(v: Double): Double = floor(v * 10 + 0.5) / 10

    /** 手机节点宽: 最宽一层 n 个并排正好放下, 夹在 104 到 146 之间。 */
    fun phoneWidth(screen: Double, n: Int): Double = floor(max(PHONE_W_MIN, min(PHONE_W_MAX, (screen - PHONE_SIDE - (n - 1) * PHONE.gapNode) / n)))

    private fun layersOf(ids: List<String>, edges: List<DepEdge>): MutableMap<String, Int> {
        val preds = LinkedHashMap<String, MutableList<String>>().apply { ids.forEach { put(it, mutableListOf()) } }
        for (e in edges) if (e.to in preds && e.from in preds) preds.getValue(e.to).add(e.from)
        val layer = LinkedHashMap<String, Int>()
        fun depth(id: String, guard: MutableSet<String>): Int {
            layer[id]?.let { return it }
            if (id in guard) return 0
            guard.add(id)
            val d = (preds.getValue(id).maxOfOrNull { depth(it, guard) } ?: -1) + 1
            guard.remove(id)
            layer[id] = d
            return d
        }
        ids.forEach { depth(it, mutableSetOf()) }
        return layer
    }

    /** 最宽一层并排几项 (只数事项)。 */
    fun widest(items: List<FlowItem>, edges: List<DepEdge>): Int =
        max(1, layersOf(items.map { it.id }, edges).values.groupingBy { it }.eachCount().values.maxOrNull() ?: 1)

    private fun crossings(upper: List<String>, lower: List<String>, hops: List<Hop>, pos: Map<String, Int>): Int {
        val set = lower.toSet()
        val hs = hops.filter { it.b in set && it.a in upper }.map { pos.getValue(it.a) to pos.getValue(it.b) }
        var n = 0
        for (i in hs.indices) for (j in i + 1 until hs.size) if ((hs[i].first - hs[j].first) * (hs[i].second - hs[j].second) < 0) n++
        return n
    }

    private fun place(want: List<Double>, weight: List<Double>, sep: List<Double>): List<Double> {
        val shift = ArrayList<Double>()
        want.indices.forEach { i -> shift.add(if (i > 0) shift[i - 1] + sep[i] else 0.0) }
        val blocks = ArrayList<Block>()
        want.forEachIndexed { i, d ->
            blocks.add(Block(weight[i], weight[i] * (d - shift[i]), 1))
            while (blocks.size > 1) {
                val b = blocks[blocks.size - 1]
                val a = blocks[blocks.size - 2]
                if (a.wt / a.w <= b.wt / b.w) break
                blocks.removeAt(blocks.size - 1)
                blocks[blocks.size - 1] = Block(a.w + b.w, a.wt + b.wt, a.n + b.n)
            }
        }
        val out = ArrayList<Double>()
        for (b in blocks) repeat(b.n) { out.add(b.wt / b.w + shift[out.size]) }
        return out
    }

    private fun median(xs: List<Pair<Double, Double>>): Double {
        val s = xs.sortedBy { it.first }
        val total = s.fold(0.0) { t, p -> t + p.second }
        var acc = 0.0
        for (i in s.indices) {
            acc += s[i].second
            if (acc * 2 > total) return s[i].first
            if (acc * 2 == total) return (s[i].first + s[i + 1].first) / 2
        }
        return s.last().first
    }

    /** 分层布局, 同协议 flowGraph。 */
    fun graph(items: List<FlowItem>, edges: List<DepEdge>, o: DepGraphOpt): DepGraph {
        val ids = items.map { it.id }
        val real = ids.toSet()
        val es = edges.filter { it.from in real && it.to in real }
        val layer = layersOf(ids, es)
        val layers = ArrayList<MutableList<String>>()
        fun put(id: String, l: Int) {
            while (layers.size <= l) layers.add(mutableListOf())
            layers[l].add(id)
        }
        ids.forEach { put(it, layer.getValue(it)) }
        val hops = ArrayList<Hop>()
        val via = es.mapIndexed { i, e ->
            val a = layer.getValue(e.from)
            val b = layer.getValue(e.to)
            val mid = ArrayList<String>()
            var prev = e.from
            for (l in a + 1 until b) {
                val d = "\u0000$i\u0000$l"
                put(d, l)
                layer[d] = l
                mid.add(d)
                hops.add(Hop(prev, d, i))
                prev = d
            }
            if (b > a) hops.add(Hop(prev, e.to, i))
            mid
        }
        val up = HashMap<String, MutableList<Hop>>()
        val down = HashMap<String, MutableList<Hop>>()
        for (h in hops) {
            up.getOrPut(h.b) { mutableListOf() }.add(h)
            down.getOrPut(h.a) { mutableListOf() }.add(h)
        }
        val pos = HashMap<String, Int>()
        fun index() = layers.forEach { l -> l.forEachIndexed { i, id -> pos[id] = i } }
        index()
        fun total() = (1 until layers.size).sumOf { crossings(layers[it - 1], layers[it], hops, pos) }
        var best = layers.map { it.toList() }
        var least = total()
        var s = 0
        while (s < SWEEPS && least > 0) {
            val downward = s % 2 == 0
            val order = if (downward) layers.drop(1) else layers.dropLast(1).reversed()
            for (l in order) {
                val key = l.associateWith { id ->
                    val xs = (if (downward) up[id].orEmpty() else down[id].orEmpty()).map { pos.getValue(if (downward) it.a else it.b) }
                    if (xs.isNotEmpty()) xs.fold(0.0) { t, x -> t + x } / xs.size else pos.getValue(id).toDouble()
                }
                val sorted = l.sortedWith(compareBy<String> { key.getValue(it) }.thenBy { pos.getValue(it) })
                l.clear()
                l.addAll(sorted)
                l.forEachIndexed { i, id -> pos[id] = i }
            }
            val n = total()
            if (n < least) { least = n; best = layers.map { it.toList() } }
            s++
        }
        best.forEachIndexed { i, l -> layers[i].clear(); layers[i].addAll(l) }
        index()
        val across = if (o.horizontal) o.h else o.w
        val along = if (o.horizontal) o.w else o.h
        val outOff = HashMap<Int, Double>()
        val inOff = HashMap<Int, Double>()
        fun spread(list: List<Hop>, end: Boolean, into: MutableMap<Int, Double>) {
            val sorted = list.sortedWith(compareBy<Hop> { pos.getValue(if (end) it.b else it.a) }.thenBy { it.e })
            sorted.forEachIndexed { k, h -> into[h.e] = ((k + 1).toDouble() / (sorted.size + 1) - 0.5) * across }
        }
        for (id in ids) {
            spread(down[id].orEmpty(), true, outOff)
            spread(up[id].orEmpty(), false, inOff)
        }
        fun offA(h: Hop) = if (h.a in real) outOff.getValue(h.e) else 0.0
        fun offB(h: Hop) = if (h.b in real) inOff.getValue(h.e) else 0.0
        fun size(id: String) = if (id in real) across else 0.0
        fun gap(a: String, b: String) = if (a in real && b in real) o.gapNode else GAP_EDGE
        val x = HashMap<String, Double>()
        fun extent(l: List<String>) = l.foldIndexed(0.0) { i, t, id -> t + size(id) + (if (i > 0) gap(l[i - 1], id) else 0.0) }
        val span = max(0.0, layers.maxOfOrNull { extent(it) } ?: 0.0)
        for (l in layers) {
            var at = (span - extent(l)) / 2
            l.forEachIndexed { i, id ->
                if (i > 0) at += gap(l[i - 1], id)
                x[id] = at + size(id) / 2
                at += size(id)
            }
        }
        fun hopW(h: Hop) = HOP_WEIGHT[(if (h.a in real) 0 else 1) + (if (h.b in real) 0 else 1)]
        fun settle(l: List<String>, want: (String) -> List<Pair<Double, Double>>) {
            val sep = l.mapIndexed { i, id -> if (i > 0) size(l[i - 1]) / 2 + gap(l[i - 1], id) + size(id) / 2 else 0.0 }
            val cands = l.map(want)
            if (cands.all { it.isEmpty() }) return
            val target = cands.map { if (it.isNotEmpty()) median(it) else null }.toMutableList()
            for (i in 1 until l.size) if (target[i] == null && target[i - 1] != null) target[i] = target[i - 1]!! + sep[i]
            for (i in l.size - 2 downTo 0) if (target[i] == null) target[i] = target[i + 1]!! - sep[i + 1]
            val weight = l.mapIndexed { i, id -> if (cands[i].isNotEmpty()) (if (id in real) 1.0 else DUMMY_WEIGHT) else FREE_WEIGHT }
            place(target.map { it!! }, weight, sep).forEachIndexed { i, v -> x[l[i]] = v }
        }
        fun fromUp(id: String) = up[id].orEmpty().map { h -> (x.getValue(h.a) + offA(h) - offB(h)) to hopW(h) }
        fun fromDown(id: String) = down[id].orEmpty().map { h -> (x.getValue(h.b) + offB(h) - offA(h)) to hopW(h) }
        repeat(ROUNDS) {
            for (l in layers.dropLast(1).reversed()) settle(l, ::fromDown)
            for (l in layers.drop(1)) settle(l, ::fromUp)
        }
        val lo = x.entries.minOf { it.value - size(it.key) / 2 }
        val hi = x.entries.maxOf { it.value + size(it.key) / 2 }
        val nodes = ids.map { id ->
            val a = layer.getValue(id) * (along + o.gapLayer)
            val c = x.getValue(id) - lo - size(id) / 2
            val (px, py) = if (o.horizontal) a to c else c to a
            DepBox(id, layer.getValue(id), round(px), round(py), o.w, o.h)
        }
        fun point(a: Double, c: Double) = if (o.horizontal) round(a) to round(c) else round(c) to round(a)
        val paths = es.mapIndexedNotNull { i, e ->
            val first = hops.firstOrNull { it.e == i } ?: return@mapIndexedNotNull null
            val last = hops.last { it.e == i }
            val la = layer.getValue(e.from) * (along + o.gapLayer)
            val lb = layer.getValue(e.to) * (along + o.gapLayer)
            val mids = via[i].flatMap { d ->
                val s0 = layer.getValue(d) * (along + o.gapLayer)
                listOf(point(s0, x.getValue(d) - lo), point(s0 + along, x.getValue(d) - lo))
            }
            DepPath(e.from, e.to, listOf(point(la + along, x.getValue(e.from) - lo + offA(first))) + mids + point(lb, x.getValue(e.to) - lo + offB(last)))
        }
        val n = max(1, layers.size)
        val length = n * along + (n - 1) * o.gapLayer
        val width = round(hi - lo)
        return DepGraph(nodes, paths, if (o.horizontal) length else width, if (o.horizontal) width else length)
    }

    /** 选中一项时亮起的线 ("前置>后续"), 同协议 flowLit。 */
    fun lit(edges: List<DepEdge>, id: String): Set<String> {
        fun walk(forward: Boolean): Set<String> {
            val found = linkedSetOf(id)
            val stack = ArrayDeque(listOf(id))
            while (stack.isNotEmpty()) {
                val cur = stack.removeLast()
                for (e in edges) {
                    val (a, b) = if (forward) e.from to e.to else e.to to e.from
                    if (a == cur && found.add(b)) stack.addLast(b)
                }
            }
            return found
        }
        val dn = walk(true)
        val upSide = walk(false)
        return edges.filter { (it.from in upSide && it.to in upSide) || (it.from in dn && it.to in dn) }.map { "${it.from}>${it.to}" }.toSet()
    }
}
