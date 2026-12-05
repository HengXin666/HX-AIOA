package com.hengxin.aioa.proto

import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToLong

// 铃铛数据道 (#431), 与 client/web/src/core/data-strip-model.ts 同规则: 每个数据来源一行的小看板, 有没有告警都列出来, 有告警的置顶
enum class StripKind { Host, Metric, Cf, Github, Space, Page, Source }

enum class StripLevel { Danger, Warning, Ok, Idle }

enum class StripTone { Warning, Danger }

data class StripDelta(val text: String, val tone: String? = null)

data class StripFig(val label: String, val value: String? = null, val time: Long? = null, val tone: StripTone? = null, val delta: StripDelta? = null)

/** derived: 客户端按数据推断的 (没更新, 离线, 过线), 界面标 "推断"; 其余是来源自己说的 (提示条, 取不到)。 */
data class StripWarn(val text: String, val level: StripTone, val derived: Boolean)

/** 推送事件里认来源用的字段: src 是来源 id, subject 是主体。 */
interface StripEvent : DataEntry {
    val title: String
    val src: String?
    val subject: String?
}

data class StripRow(
    val id: String,
    val kind: StripKind,
    val title: String,
    val icon: String? = null,
    val figs: List<StripFig> = emptyList(),
    val spark: List<Float>? = null,
    val at: Long? = null,
    val reported: Boolean = false,
    val loading: Boolean = false,
    val note: String? = null,
    val seen: Long? = null,
    val declared: Boolean = false,
    val warns: List<StripWarn> = emptyList(),
    val alerts: List<StripEvent> = emptyList(),
    val events: List<StripEvent> = emptyList(),
    val level: StripLevel = StripLevel.Idle,
    val owns: ((StripEvent) -> Boolean)? = null,
)

/** 来源接口的结果: 还在取, 取到, 取不到 (status 是 HTTP 状态)。 */
data class Fetched<T>(val data: T? = null, val error: String? = null, val status: Int = 0, val busy: Boolean = false) {
    companion object {
        fun <T> busy(): Fetched<T> = Fetched(busy = true)
    }
}

const val MAX_FIGS = 3
const val MAX_KPI = 4
const val NOT_REPORTED = "未上报"
private const val MINUTE = 60_000L
private const val HOUR = 60 * MINUTE
private const val ROUND_ABOVE = 100.0
private const val DAYS_FROM_HOURS = 48
private val ALERT_SEVERITIES = setOf(SEVERITY_CRITICAL, SEVERITY_WARNING)

fun isAlert(e: StripEvent): Boolean = e.severity in ALERT_SEVERITIES

/** 同 Web fmtNum: 100 以上取整, 否则一位小数并去掉 .0。 */
fun fmtNum(v: Double): String {
    if (!v.isFinite()) return v.toString()
    return if (abs(v) >= ROUND_ABOVE) Math.round(v).toString() else String.format(Locale.US, "%.1f", v).removeSuffix(".0")
}

fun span(ms: Long): String = when {
    ms < HOUR -> "${max(1L, (ms.toDouble() / MINUTE).roundToLong())} 分钟"
    ms < DAYS_FROM_HOURS * HOUR -> "${(ms.toDouble() / HOUR).roundToLong()} 小时"
    else -> "${(ms.toDouble() / (24 * HOUR)).roundToLong()} 天"
}

/** 超过约定间隔的 factor 倍还没新数据, 推断为停了 (工作台约定 2 倍算过期, docs/api/spaces.md)。 */
fun staleWarn(at: Long?, expectMs: Long?, now: Long, factor: Int = 2): StripWarn? {
    if (at == null || at == 0L || expectMs == null || expectMs == 0L || now - at <= expectMs * factor) return null
    return StripWarn("${span(now - at)}没更新", StripTone.Warning, true)
}

fun levelOf(r: StripRow): StripLevel = when {
    r.alerts.any { it.severity == SEVERITY_CRITICAL } || r.warns.any { it.level == StripTone.Danger } -> StripLevel.Danger
    r.alerts.any { it.severity == SEVERITY_WARNING } || r.warns.any { it.level == StripTone.Warning } -> StripLevel.Warning
    r.reported && !r.loading -> StripLevel.Ok
    else -> StripLevel.Idle
}

private fun sourceRow(group: String, items: List<StripEvent>): StripRow {
    val latest = items.reduce { a, b -> if (b.ts > a.ts) b else a }
    val crit = items.count { it.severity == SEVERITY_CRITICAL }
    val figs = listOf(StripFig("未处理", items.size.toString())) + if (crit > 0) listOf(StripFig("严重", crit.toString(), tone = StripTone.Danger)) else emptyList()
    return StripRow("source:${latest.src ?: group}", StripKind.Source, group, figs = figs, at = latest.ts, note = latest.title, reported = true, events = items)
}

/** 把推送事件挂到它所属的来源行上, 认不出归属的按来源各成一行; 再算状态与排序。 */
fun assemble(drafts: List<StripRow>, events: List<StripEvent>): List<StripRow> {
    val owned = drafts.map { mutableListOf<StripEvent>() }
    val loose = LinkedHashMap<String, MutableList<StripEvent>>()
    for (e in events) {
        val i = drafts.indexOfFirst { it.owns?.invoke(e) == true }
        if (i >= 0) owned[i] += e else loose.getOrPut(e.group) { mutableListOf() } += e
    }
    val rows = drafts.mapIndexed { i, d -> d.copy(events = owned[i]) } + loose.map { (g, items) -> sourceRow(g, items) }
    return rows.map { r ->
        val evs = r.events.sortedByDescending { it.ts }
        val withAlerts = r.copy(events = evs, alerts = evs.filter(::isAlert), owns = null)
        withAlerts.copy(level = levelOf(withAlerts))
    }.sortedBy { it.level.ordinal }
}

/** 数据道标签上的数: 有告警 (推送的或推断的) 的来源行数。 */
fun stripBadge(rows: List<StripRow>): Int = rows.count { it.level == StripLevel.Danger || it.level == StripLevel.Warning }
