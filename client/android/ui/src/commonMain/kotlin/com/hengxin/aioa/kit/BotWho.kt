package com.hengxin.aioa.kit

// Agent 看板的行改成真名并一人一行 (#1667, 同 Web ui/overview/bot-who.ts): hxoad 的行名是连接令牌身份名 (agent-23, direct-henglian2),
// 总览令牌回应的 who 把连接令牌对应到接入名; Hub 转来的外接行 (ext:ctx:<接入>) 本来就是接入名。显示名相同 (不分大小写) 的并成一行。

data class OvWho(val grant: String, val name: String)

private const val EXT_CTX = "ext:ctx:"
const val LAZY_SYNC = "hxoa-lazy-sync"
const val LAZY_SYNC_NAME = "工作区同步"
private val RANK = mapOf("working" to 0, "idle" to 1, "quiet" to 2)

/** 这一行显示成谁; second 为真是接入名 (不是令牌身份名)。 */
fun botNameOf(r: BotRow, who: Map<String, OvWho>): Pair<String, Boolean> {
    if (r.id.startsWith(EXT_CTX)) return r.label to true
    who[r.id.substringBefore(':')]?.let { return it.name to true }
    return (if (r.label == LAZY_SYNC) LAZY_SYNC_NAME else r.label) to false
}

private fun join(a: BotRow, b: BotRow): BotRow {
    val nw = if (b.last > a.last) b else a
    return nw.copy(
        id = a.id,
        label = a.label,
        state = if ((RANK[a.state] ?: 3) <= (RANK[b.state] ?: 3)) a.state else b.state,
        sessions = a.sessions + b.sessions,
        attention = a.attention + b.attention,
        running = a.running || b.running,
        step = nw.step.ifEmpty { (if (nw === a) b else a).step },
        stepTitle = nw.stepTitle.ifEmpty { (if (nw === a) b else a).stepTitle },
        todayMs = a.todayMs + b.todayMs,
        segs = (a.segs + b.segs).sortedBy { it.first },
    )
}

/** 换成真名, 同名 (不分大小写) 的并成一行: 时长相加, 时段合并, 状态取最忙; 显示名取接入名那一行的写法。 */
fun botsByPerson(rows: List<BotRow>, who: Map<String, OvWho>): List<BotRow> {
    val m = LinkedHashMap<String, Pair<BotRow, Boolean>>()
    for (r in rows) {
        val (name, real) = botNameOf(r, who)
        val k = name.lowercase()
        val row = r.copy(label = name)
        val o = m[k]
        m[k] = if (o == null) row to real else join(o.first, row).copy(label = if (real && !o.second) name else o.first.label) to (o.second || real)
    }
    return m.values.map { it.first }
}
