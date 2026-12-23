package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.TodoRow

// 先后依赖与「接下来」(#1100): 照协议 protocol/src/v1/todo-next.ts 移植, 单测 TodoNextTest 读同一份 protocol/fixtures/todo/next.json
const val MAX_TODO_AFTER = 20

enum class TodoFlowStatus { NEXT, BLOCKED, HOLD, DONE }

/** waiting: 卡住它的前置 id (按 after 的顺序); unlocks: 还在等它的后续 id (按输入顺序), 它结束了就空。 */
data class TodoFlow(val status: TodoFlowStatus, val waiting: List<String>, val unlocks: List<String>)

private fun ended(state: String) = state == TodoRow.STATE_DONE || state == TodoRow.STATE_DROPPED

/** 一个群里每条待办的流转状态 (键是待办 id); 指向不存在或已结束的前置视为已满足。 */
fun todoFlow(items: List<TodoRow>): Map<String, TodoFlow> {
    val byId = items.associateBy { it.id }
    val waiting = items.associate { it.id to ArrayList<String>() }
    val unlocks = items.associate { it.id to ArrayList<String>() }
    val status = HashMap<String, TodoFlowStatus>()
    for (t in items) {
        if (ended(t.state)) continue
        for (a in t.after.distinct()) {
            val pre = byId[a]
            if (a == t.id || pre == null || ended(pre.state)) continue
            waiting.getValue(t.id).add(a)
            unlocks.getValue(a).add(t.id)
        }
        status[t.id] = when {
            t.state == TodoRow.STATE_HOLD -> TodoFlowStatus.HOLD
            waiting.getValue(t.id).isNotEmpty() -> TodoFlowStatus.BLOCKED
            else -> TodoFlowStatus.NEXT
        }
    }
    return items.associate { it.id to TodoFlow(status[it.id] ?: TodoFlowStatus.DONE, waiting.getValue(it.id), unlocks.getValue(it.id)) }
}

/** 「接下来」: 只留 NEXT 的, 进行中在前, 再按星标, 截止近, prio, 解锁多, 创建早, id 排。 */
fun nextOrder(items: List<TodoRow>, flow: Map<String, TodoFlow>, key: (TodoRow) -> String = { it.id }): List<TodoRow> =
    items.filter { flow[key(it)]?.status == TodoFlowStatus.NEXT }.sortedWith(
        compareBy<TodoRow> { if (it.state == TodoRow.STATE_DOING) 0 else 1 }
            .thenBy { if (it.star) 0 else 1 }
            .thenBy { it.due ?: Long.MAX_VALUE }
            .thenBy { it.prio }
            .thenByDescending { flow[key(it)]?.unlocks?.size ?: 0 }
            .thenBy { it.created }
            .thenBy { it.id },
    )

/** 把 id 的前置写成 after 前的整群校验: 自己, 超量, 成环; 通过返回 null。 */
fun afterError(items: List<TodoRow>, id: String, after: List<String>): String? {
    if (id in after) return "after 不能含自己"
    if (after.toSet().size > MAX_TODO_AFTER) return "after 最多 $MAX_TODO_AFTER 个前置"
    val edges = items.associate { it.id to it.after }.toMutableMap()
    edges[id] = after
    val seen = HashSet<String>()
    val path = arrayListOf(id)
    fun dfs(cur: String): Boolean {
        for (nx in edges[cur].orEmpty()) {
            if (nx == id) return true
            if (!seen.add(nx)) continue
            path.add(nx)
            if (dfs(nx)) return true
            path.removeAt(path.lastIndex)
        }
        return false
    }
    return if (dfs(id)) "前置成环: ${(path + id).joinToString(" -> ")}" else null
}

/**
 * 「接下来」视图的数据 (跨群): 每个群各算一遍流转, 键是 "<群>:<待办 id>"。
 * next 按 [nextOrder]; blocked / hold 按创建先后; done 只计数 (已完成不画)。
 */
class TodoNextBoard(val next: List<TodoRow>, val blocked: List<TodoRow>, val hold: List<TodoRow>, val done: Int, private val flow: Map<String, TodoFlow>, private val byKey: Map<String, TodoRow>) {
    fun flowOf(r: TodoRow): TodoFlow? = flow[keyOf(r)]

    /** 卡住它的前置的标题 (同群)。 */
    fun waitingTitles(r: TodoRow): List<String> = flowOf(r)?.waiting.orEmpty().mapNotNull { byKey["${r.channel}:$it"]?.title }

    companion object {
        fun keyOf(r: TodoRow) = "${r.channel}:${r.id}"

        /** 流转按全部 rows 算 (前置被筛掉也照样卡人), 列出来的只留 keep 通过的。 */
        fun of(rows: List<TodoRow>, keep: (TodoRow) -> Boolean = { true }): TodoNextBoard {
            val flow = HashMap<String, TodoFlow>()
            rows.groupBy { it.channel }.forEach { (ch, rs) -> todoFlow(rs).forEach { (id, f) -> flow["$ch:$id"] = f } }
            val shown = rows.filter(keep)
            fun pick(s: TodoFlowStatus) = shown.filter { flow[keyOf(it)]?.status == s }.sortedBy { it.created }
            return TodoNextBoard(nextOrder(shown, flow, ::keyOf), pick(TodoFlowStatus.BLOCKED), pick(TodoFlowStatus.HOLD), rows.count { it.finished }, flow, rows.associateBy(::keyOf))
        }
    }
}
