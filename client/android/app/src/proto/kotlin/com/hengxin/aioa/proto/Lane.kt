package com.hengxin.aioa.proto

/** 铃铛两道 (#270), 与协议 protocol/src/v1/lane.ts 同表同结果: 协作 = 要我回应的会话与任务, 数据 = 推送源的指标, 告警, 报告。 */
enum class Lane { Collab, Data }

private enum class Origin { Member, Source }

private const val KIND_TASK = "task"
private const val KIND_EVENT = "event"
private const val KIND_METRIC = "metric"
private const val KIND_REPORT = "report"
const val SEVERITY_CRITICAL = "critical"
const val SEVERITY_WARNING = "warning"

// 按来源分道, 不看内容; 成员发的 need_me 事件 (手动提醒) 归协作, 推送源发的归数据
private val LANE_TABLE: Map<String, Map<Origin, Lane>> = mapOf(
    KIND_TASK to mapOf(Origin.Member to Lane.Collab, Origin.Source to Lane.Collab),
    KIND_EVENT to mapOf(Origin.Member to Lane.Collab, Origin.Source to Lane.Data),
    KIND_METRIC to mapOf(Origin.Member to Lane.Data, Origin.Source to Lane.Data),
    KIND_REPORT to mapOf(Origin.Member to Lane.Data, Origin.Source to Lane.Data),
)

/** chat: 会话行 (@我, 回复我, 私聊未读) 一律协作; by: 发送者账号 id, 有它是账号成员发的。认不出的 kind 当数据。 */
fun laneOf(kind: String, by: String? = null, chat: Boolean = false): Lane =
    if (chat) Lane.Collab else LANE_TABLE[kind]?.get(if (by.isNullOrEmpty()) Origin.Source else Origin.Member) ?: Lane.Data

// 数据道置顶顺序: critical 最前, warning 其次, 其余按时间
private val PIN_RANK = mapOf(SEVERITY_CRITICAL to 0, SEVERITY_WARNING to 1)
private const val UNPINNED = 2

fun pinRank(severity: String): Int = PIN_RANK[severity] ?: UNPINNED

/** 数据道的一条: id 同一个指标 (来源 + 字段) 或同一个事件; group 是来源。 */
interface DataEntry {
    val id: String
    val group: String
    val severity: String
    val ts: Long
}

data class DataGroup<T : DataEntry>(val group: String, val items: List<T>)

private val BY_PIN = compareBy<DataEntry>({ pinRank(it.severity) }, { -it.ts })

/** 同 id 只留最新 (指标是看板不是流), 按来源分组; 组内与组间都是严重的置顶, 再按最新时间。 */
fun <T : DataEntry> dataGroups(entries: List<T>): List<DataGroup<T>> {
    val latest = LinkedHashMap<String, T>()
    for (e in entries) if ((latest[e.id]?.ts ?: Long.MIN_VALUE) < e.ts) latest[e.id] = e
    return latest.values.sortedWith(BY_PIN).groupBy { it.group }.map { (g, items) -> DataGroup(g, items) }.sortedWith(compareBy(BY_PIN) { it.items.first() })
}

/** 铃铛角标: 协作道未处理的, 加数据道里没确认的 critical; 其余数据不打扰。 */
fun bellCount(collab: Int, data: List<Pair<String, Boolean>>): Int = collab + data.count { (severity, acked) -> severity == SEVERITY_CRITICAL && !acked }
