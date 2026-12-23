package com.hengxin.aioa.kit

// 依赖流 (#1104) 的轨道与关系图排法: 照协议 protocol/src/v1/flow-layout.ts 移植, 单测 FlowLayoutTest 与服务端读同一份 protocol/fixtures/flow/layout.json

/** 一项: 状态取协议 ViewFlowState (next / wait / done / drop / hold), after 是前置 id。 */
data class FlowItem(
    val id: String,
    val title: String,
    val state: String,
    val after: List<String> = emptyList(),
    val meta: String? = null,
    val tone: String? = null,
    val unlocks: Int = 0,
    val place: String? = null,
)

/** 一条依赖: from 前置, to 后续。 */
data class DepEdge(val from: String, val to: String)
data class FlowSeg(val k: String, val lane: Int, val hot: Boolean)
data class FlowRailRow(val id: String, val col: Int, val segs: List<FlowSeg>)
data class FlowRail(val cols: Int, val rows: List<FlowRailRow>)
data class DepBox(val id: String, val layer: Int, val x: Double, val y: Double, val w: Double, val h: Double)
data class DepPath(val from: String, val to: String, val pts: List<Pair<Double, Double>>)
data class DepGraph(val nodes: List<DepBox>, val edges: List<DepPath>, val width: Double, val height: Double)
data class DepGraphOpt(val horizontal: Boolean, val w: Double, val h: Double, val gapLayer: Double, val gapNode: Double)

object FlowLayout {
    val ENDED = setOf("done", "drop")
    val DESK = DepGraphOpt(true, 184.0, 60.0, 72.0, 28.0)
    val PHONE = DepGraphOpt(false, 128.0, 60.0, 56.0, 20.0)
    const val RAIL_MAX_PHONE = 3
    private const val SWEEPS = 4

    /** 组内要画的边: 只认指向组内的前置, 去重去自环; ended 为假时去掉端点已结束的; 再去掉冗余的。 */
    fun edges(items: List<FlowItem>, ended: Boolean): List<DepEdge> {
        val by = items.associateBy { it.id }
        val out = linkedMapOf<String, LinkedHashSet<String>>().apply { items.forEach { put(it.id, LinkedHashSet()) } }
        for (t in items) {
            if (!ended && t.state in ENDED) continue
            for (a in t.after) {
                val pre = by[a] ?: continue
                if (a == t.id || (!ended && pre.state in ENDED)) continue
                out.getValue(a).add(t.id)
            }
        }
        fun reach(from: String, skip: String): Boolean {
            val seen = HashSet<String>()
            val stack = ArrayDeque(out.getValue(from).filter { it != skip })
            while (stack.isNotEmpty()) {
                val x = stack.removeLast()
                if (x == skip) return true
                if (!seen.add(x)) continue
                out[x]?.forEach { stack.addLast(it) }
            }
            return false
        }
        return items.flatMap { t -> out.getValue(t.id).filter { !reach(t.id, it) }.map { DepEdge(t.id, it) } }
    }

    private class Lane(val targets: LinkedHashSet<String>, var hot: Boolean)

    /** 列表左侧的轨道: 一对多共用一条轨道, 只等同一项的几条汇成一条。 */
    fun rail(items: List<FlowItem>, edges: List<DepEdge>): FlowRail {
        val idx = items.withIndex().associate { it.value.id to it.index }
        val succ = HashMap<String, MutableList<String>>()
        for (e in edges) {
            val a = idx[e.from] ?: continue
            val b = idx[e.to] ?: continue
            if (b <= a) continue
            succ.getOrPut(e.from) { mutableListOf() }.add(e.to)
        }
        val lanes = mutableListOf<Lane?>()
        fun free(): Int = lanes.indexOf(null).let { if (it < 0) lanes.size else it }
        fun set(i: Int, l: Lane?) { while (lanes.size <= i) lanes.add(null); lanes[i] = l }
        var cols = 0
        val rows = items.map { t ->
            val ins = lanes.withIndex().filter { it.value?.targets?.contains(t.id) == true }.map { it.index }
            val col = if (ins.isNotEmpty()) ins.min() else free()
            val segs = ins.map { FlowSeg("in", it, lanes[it]!!.hot) }.toMutableList()
            for (i in ins) lanes[i]!!.targets.remove(t.id)
            for (i in lanes.indices) {
                val l = lanes[i] ?: continue
                if (l.targets.isNotEmpty()) segs.add(FlowSeg("pass", i, l.hot)) else lanes[i] = null
            }
            val s = succ[t.id].orEmpty()
            if (s.isNotEmpty()) {
                val hot = t.state == "next"
                val same = if (s.size == 1) lanes.indexOfFirst { it != null && it.targets.size == 1 && s[0] in it.targets } else -1
                val lane = if (same >= 0) same else if (lanes.getOrNull(col) != null) free() else col
                if (same >= 0) lanes[same]!!.hot = lanes[same]!!.hot || hot else set(lane, Lane(LinkedHashSet(s), hot))
                segs.add(FlowSeg("out", lane, lanes[lane]!!.hot))
            }
            cols = maxOf(cols, col + 1, segs.maxOfOrNull { it.lane + 1 } ?: 0)
            FlowRailRow(t.id, col, segs)
        }
        return FlowRail(cols, rows)
    }

    /** 分层布局: 没有前置的在第一层, 跨层的边经过占位点, 层内按重心排。 */
    fun graph(items: List<FlowItem>, edges: List<DepEdge>, o: DepGraphOpt): DepGraph {
        val ids = items.map { it.id }
        val preds = linkedMapOf<String, MutableList<String>>().apply { ids.forEach { put(it, mutableListOf()) } }
        for (e in edges) if (e.to in preds && e.from in preds) preds.getValue(e.to).add(e.from)
        val layer = HashMap<String, Int>()
        fun depth(id: String, guard: MutableSet<String>): Int {
            layer[id]?.let { return it }
            if (!guard.add(id)) return 0
            val d = (preds.getValue(id).maxOfOrNull { depth(it, guard) } ?: -1) + 1
            guard.remove(id)
            layer[id] = d
            return d
        }
        ids.forEach { depth(it, HashSet()) }
        val layers = mutableListOf<MutableList<String>>()
        fun put(id: String, l: Int) { while (layers.size <= l) layers.add(mutableListOf()); layers[l].add(id) }
        ids.forEach { put(it, layer.getValue(it)) }
        val chains = mutableListOf<Pair<DepEdge, List<String>>>()
        val up = LinkedHashMap<String, MutableList<String>>()
        for (e in edges) {
            val a = layer[e.from] ?: continue
            val b = layer[e.to] ?: continue
            if (b <= a) continue
            val via = mutableListOf<String>()
            var prev = e.from
            for (l in a + 1 until b) {
                val d = "\u0000${e.from}\u0000${e.to}\u0000$l"
                put(d, l)
                layer[d] = l
                via.add(d)
                up.getOrPut(d) { mutableListOf() }.add(prev)
                prev = d
            }
            up.getOrPut(e.to) { mutableListOf() }.add(prev)
            chains.add(e to via)
        }
        val down = LinkedHashMap<String, MutableList<String>>()
        for ((b, ays) in up) for (a in ays) down.getOrPut(a) { mutableListOf() }.add(b)
        val pos = HashMap<String, Int>()
        layers.forEach { l -> l.forEachIndexed { i, id -> pos[id] = i } }
        fun bary(id: String, nb: Map<String, List<String>>): Double {
            val xs = nb[id].orEmpty().map { pos.getValue(it).toDouble() }
            return if (xs.isEmpty()) pos.getValue(id).toDouble() else xs.sum() / xs.size
        }
        repeat(SWEEPS) { s ->
            val nb = if (s % 2 == 0) up else down
            val order = if (s % 2 == 0) layers.drop(1) else layers.dropLast(1).reversed()
            for (l in order) {
                val key = l.associateWith { bary(it, nb) }
                l.sortWith(compareBy<String>({ key.getValue(it) }, { pos.getValue(it) }))
                l.forEachIndexed { i, id -> pos[id] = i }
            }
        }
        val along = if (o.horizontal) o.w else o.h
        val across = if (o.horizontal) o.h else o.w
        val widest = maxOf(1, layers.maxOfOrNull { it.size } ?: 0)
        val span = widest * across + (widest - 1) * o.gapNode
        val at = HashMap<String, Pair<Double, Double>>()
        layers.forEachIndexed { li, l ->
            val own = l.size * across + (l.size - 1) * o.gapNode
            l.forEachIndexed { i, id ->
                val a = li * (along + o.gapLayer)
                val c = (span - own) / 2 + i * (across + o.gapNode)
                at[id] = if (o.horizontal) a to c else c to a
            }
        }
        val nodes = ids.map { id -> at.getValue(id).let { (x, y) -> DepBox(id, layer.getValue(id), x, y, o.w, o.h) } }
        fun centre(id: String) = at.getValue(id).let { (x, y) -> (x + o.w / 2) to (y + o.h / 2) }
        val paths = chains.map { (e, via) ->
            val (fx, fy) = centre(e.from)
            val (tx, ty) = centre(e.to)
            val start = if (o.horizontal) (fx + o.w / 2) to fy else fx to (fy + o.h / 2)
            val end = if (o.horizontal) (tx - o.w / 2) to ty else tx to (ty - o.h / 2)
            DepPath(e.from, e.to, listOf(start) + via.map(::centre) + listOf(end))
        }
        val n = maxOf(1, layers.size)
        val length = n * along + (n - 1) * o.gapLayer
        return DepGraph(nodes, paths, if (o.horizontal) length else span, if (o.horizontal) span else length)
    }

    /** 加 from → to 会不会成环: 会就返回环上的 id (从 to 顺着后续走回 from)。 */
    fun cycle(items: List<FlowItem>, from: String, to: String): List<String>? {
        if (from == to) return listOf(from)
        val next = HashMap<String, MutableList<String>>()
        for (t in items) for (a in t.after) next.getOrPut(a) { mutableListOf() }.add(t.id)
        val seen = hashSetOf(to)
        val path = mutableListOf(to)
        fun dfs(cur: String): Boolean {
            for (n in next[cur].orEmpty()) {
                if (n == from) { path.add(n); return true }
                if (!seen.add(n)) continue
                path.add(n)
                if (dfs(n)) return true
                path.removeAt(path.lastIndex)
            }
            return false
        }
        return if (dfs(to)) path else null
    }

    /** 选中一项时亮起的前后链。 */
    fun chain(edges: List<DepEdge>, id: String): Set<String> {
        val out = linkedSetOf(id)
        for (fwd in listOf(true, false)) {
            val stack = ArrayDeque(listOf(id))
            while (stack.isNotEmpty()) {
                val cur = stack.removeLast()
                for (e in edges) {
                    val (a, b) = if (fwd) e.from to e.to else e.to to e.from
                    if (a == cur && out.add(b)) stack.addLast(b)
                }
            }
        }
        return out
    }
}
