package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.ItemCategory
import com.hengxin.aioa.kit.METRIC_UNITS
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PvCell
import com.hengxin.aioa.kit.PvKpi
import com.hengxin.aioa.kit.PvNode
import com.hengxin.aioa.kit.PvRow
import com.hengxin.aioa.kit.Space
import kotlin.math.roundToInt

// 每种来源怎么取 "最重点的几个数", 与 client/web/src/core/data-strip-derive.ts 同规则: 来源声明了 kpi 就用它, 没声明按启发式从它已经在画的数据里挑
private const val PCT = 100
private const val DISK_WARN = 90.0
private const val QUOTA_WARN = 0.8
private const val QUOTA_DANGER = 0.95
// 主机指标默认约每分钟一次; 离线由 hosts 帧的 online 说, 这里只推断 "在线却很久没新指标"
private const val HOST_EXPECT_MS = 60_000L
private const val HOST_STALE_FACTOR = 5
private const val METRIC_EXPECT_MS = 5 * 60_000L
private const val SPARK_DAYS = 14
private const val SEC_MS = 1000L
private const val HTTP_FORBIDDEN = 403
private const val HTTP_NOT_FOUND = 404
private const val WARN_KEY = "warn"
private const val CRIT_KEY = "crit"
private const val TONE_WARNING = "warning"
private const val TONE_DANGER = "danger"
private val HOST_FIELDS = listOf("cpu", "mem", "disk")
private val GITHUB = Regex("github", RegexOption.IGNORE_CASE)
private val CLOUDFLARE = Regex("^(cf|cloudflare)\\b", RegexOption.IGNORE_CASE)
// 同协议 METRIC_FIELDS 的显示名
private val FIELD_NAMES = mapOf(
    "cpu" to "CPU", "mem" to "内存", "disk" to "磁盘", "gpu" to "GPU", "temp" to "温度", "load" to "负载",
    "net" to "网络", "up" to "在线", "rx" to "下行", "tx" to "上行",
)

data class StripHost(val subject: String, val online: Boolean, val seen: Long, val hostname: String?, val lastTs: Long?, val values: Map<String, Double>, val avail: Double?)
data class StripMetric(val ts: Long, val values: Map<String, Double>, val units: Map<String, String> = emptyMap())
data class StripQuota(val label: String, val used: Double, val limit: Double)
data class StripCf(val configured: Boolean, val at: Long? = null, val items: List<StripQuota> = emptyList())
data class StripGithub(val login: String?, val commits: List<Int>, val openPrs: Int, val streak: Int, val syncedAt: Long?)
data class StripValue(val subject: String, val field: String, val value: Double, val ts: Long, val unit: String? = null)
data class StripSpaceData(val values: List<StripValue>, val eventTs: List<Long>)
data class StripSpace(val space: Space, val data: Fetched<StripSpaceData>, val series: Map<String, List<Float>> = emptyMap())
data class StripMount(val id: String, val plugin: String, val view: String, val title: String, val icon: String? = null)
data class StripPage(val mount: StripMount, val view: Fetched<PluginView>)

/** 数据道的输入: 客户端手上已有的全部数据来源; cf / github 为 null 表示这个账号看不到 (不出行)。 */
data class StripInput(
    val hosts: List<StripHost>,
    val metrics: Map<String, StripMetric>,
    val cf: Fetched<StripCf>?,
    val github: Fetched<StripGithub>?,
    val spaces: List<StripSpace>,
    val pages: List<StripPage>,
    val events: List<StripEvent>,
)

private fun unitOf(field: String, units: Map<String, String>) = units[field] ?: METRIC_UNITS[field].orEmpty()
private fun fieldName(field: String) = FIELD_NAMES[field] ?: field
private fun toneOf(tone: String?): StripTone? = when (tone) {
    TONE_WARNING -> StripTone.Warning
    TONE_DANGER -> StripTone.Danger
    else -> null
}

private fun metricFigs(values: Map<String, Double>, units: Map<String, String> = emptyMap()): List<StripFig> {
    val keys = HOST_FIELDS.filter { it in values } + values.keys.filter { it !in HOST_FIELDS }
    return keys.take(MAX_FIGS).map { StripFig(fieldName(it), "${fmtNum(values.getValue(it))}${unitOf(it, units)}") }
}

private fun loading(r: StripRow) = r.copy(loading = true)
private fun unreachable(r: StripRow, error: String?, text: String) = r.copy(note = error, warns = listOf(StripWarn(text, StripTone.Warning, false)))

fun hostDraft(h: StripHost, now: Long): StripRow {
    val warns = mutableListOf<StripWarn>()
    if (!h.online) warns += StripWarn("离线", StripTone.Danger, false) else staleWarn(h.lastTs, HOST_EXPECT_MS, now, HOST_STALE_FACTOR)?.let { warns += it }
    h.values["disk"]?.takeIf { it >= DISK_WARN }?.let { warns += StripWarn("磁盘 ${fmtNum(it)}%", StripTone.Warning, true) }
    val figs = metricFigs(h.values)
    val shown = if (h.avail != null && figs.size < MAX_FIGS) figs + StripFig("可用", "%.1f%%".format(java.util.Locale.US, h.avail)) else figs
    return StripRow(
        "host:${h.subject}", StripKind.Host, h.hostname?.ifEmpty { null } ?: h.subject, figs = shown, at = h.lastTs ?: h.seen,
        reported = figs.isNotEmpty(), seen = h.seen, warns = warns, owns = { it.subject == h.subject },
    )
}

/** metrics/latest 里不是主机的主体 (Beszel, Netdata 等推来的), 各成一行。 */
fun metricDraft(subject: String, m: StripMetric, now: Long): StripRow = StripRow(
    "metric:$subject", StripKind.Metric, subject, figs = metricFigs(m.values, m.units), at = m.ts, reported = m.values.isNotEmpty(),
    warns = listOfNotNull(staleWarn(m.ts, METRIC_EXPECT_MS, now)), owns = { it.subject == subject },
)

/** CF 用量: 最紧的几项额度, 用到八成推断为警告, 九成五为严重。403 (不是主人) 不出行。 */
fun cfDraft(r: Fetched<StripCf>): StripRow? {
    if (r.status == HTTP_FORBIDDEN) return null
    val base = StripRow("cf", StripKind.Cf, "Cloudflare 用量", owns = { CLOUDFLARE.containsMatchIn(it.src.orEmpty()) })
    if (r.busy) return loading(base)
    if (r.error != null) return unreachable(base, r.error, "取不到用量")
    val u = r.data
    if (u == null || !u.configured) return base.copy(note = "服务端没有配置 CF 读取令牌")
    val items = u.items.filter { it.limit > 0 }.sortedByDescending { it.used / it.limit }
    val warns = items.mapNotNull { i ->
        val f = i.used / i.limit
        if (f >= QUOTA_WARN) StripWarn("${i.label} 已用 ${(f * PCT).roundToInt()}%", if (f >= QUOTA_DANGER) StripTone.Danger else StripTone.Warning, true) else null
    }
    val figs = items.take(MAX_FIGS).map { i ->
        val f = i.used / i.limit
        StripFig(i.label, "${(f * PCT).roundToInt()}%", tone = if (f >= QUOTA_DANGER) StripTone.Danger else if (f >= QUOTA_WARN) StripTone.Warning else null)
    }
    return base.copy(figs = figs, at = u.at, reported = figs.isNotEmpty(), warns = warns)
}

/** GitHub: 今天提交, 开着的 PR, 连续天数, 走势是每天提交数。403 / 404 是没启用插件, 不出行。 */
fun githubDraft(r: Fetched<StripGithub>): StripRow? {
    if (r.status == HTTP_FORBIDDEN || r.status == HTTP_NOT_FOUND) return null
    val base = StripRow("github", StripKind.Github, "GitHub", owns = { GITHUB.containsMatchIn(it.src.orEmpty()) || GITHUB.containsMatchIn(it.group) })
    if (r.busy) return loading(base)
    val d = r.data
    if (r.error != null || d == null) return unreachable(base, r.error, "取不到 GitHub 数据")
    val days = d.commits.takeLast(SPARK_DAYS)
    return base.copy(
        title = d.login?.let { "GitHub · $it" } ?: "GitHub",
        figs = listOf(StripFig("今天提交", (days.lastOrNull() ?: 0).toString()), StripFig("开着的 PR", d.openPrs.toString()), StripFig("连续", "${d.streak} 天")),
        spark = days.map { it.toFloat() }, at = d.syncedAt, reported = true,
    )
}

private fun str(props: Map<String, Any?>, k: String) = props[k] as? String
private fun num(props: Map<String, Any?>, k: String) = (props[k] as? Number)?.toDouble()

/** 插件空间: kpi 声明的组件, 否则按面板顺序的指标组件; 过了组件自己写的 warn / crit 线推断告警, 超过面板刷新间隔两倍没新值推断为停了。 */
fun spaceDraft(s: Space, r: Fetched<StripSpaceData>, now: Long, series: Map<String, List<Float>> = emptyMap()): StripRow {
    val items = s.panels.flatMap { p -> p.items.map { it to p.everySec?.let { e -> e * SEC_MS } } }
    val metricItems = items.filter { (it, _) -> it.category == ItemCategory.Metric && it.binds.isNotEmpty() }
    val picked = if (s.kpi.isNotEmpty()) s.kpi.flatMap { id -> metricItems.filter { it.first.id == id } } else metricItems
    val base = StripRow(
        "space:${s.id}", StripKind.Space, s.title, icon = s.layout.icon ?: s.icon, declared = s.kpi.isNotEmpty(), seen = s.updated,
        owns = { e -> s.origin != null && e.src == s.origin },
    )
    if (r.busy) return loading(base)
    if (r.error != null) return unreachable(base, r.error, "取不到数据")
    val values = r.data?.values.orEmpty()
    val figs = mutableListOf<StripFig>()
    val warns = mutableListOf<StripWarn>()
    var spark: List<Float>? = null
    var at = 0L
    for ((it, every) in picked) for (b in it.binds) {
        val v = values.firstOrNull { x -> x.subject == b.subject && x.field == b.field } ?: continue
        at = maxOf(at, v.ts)
        val label = str(it.props, "label") ?: it.title ?: "${b.subject} ${fieldName(b.field)}"
        val crit = num(it.props, CRIT_KEY)
        val warn = num(it.props, WARN_KEY)
        val level = if (crit != null && v.value >= crit) StripTone.Danger else if (warn != null && v.value >= warn) StripTone.Warning else null
        if (level != null) warns += StripWarn("$label ${fmtNum(v.value)}${v.unit.orEmpty()}", level, true)
        if (figs.size < MAX_FIGS) figs += StripFig(label, "${fmtNum(v.value)}${str(it.props, "unit") ?: v.unit.orEmpty()}", tone = level)
        val pts = series["${b.subject}|${b.field}"]
        if (spark == null && pts != null && pts.size > 1) spark = pts
        val stale = staleWarn(v.ts, every, now)
        if (stale != null && warns.none { w -> w.text == stale.text }) warns += stale
    }
    val events = r.data?.eventTs.orEmpty()
    if (figs.isEmpty() && events.isNotEmpty()) figs += StripFig("最近动态", events.size.toString())
    return base.copy(figs = figs, spark = spark, at = at.takeIf { it > 0 } ?: events.firstOrNull(), reported = figs.isNotEmpty(), warns = warns)
}

class ViewFigs(val figs: List<StripFig>, val spark: List<Float>?, val at: Long?, val warns: List<StripWarn>, val declared: Boolean)

private fun cellFig(c: PvCell) = StripFig(c.label, c.value, c.time?.at, toneOf(c.tone))
private fun kpiFig(k: PvKpi) = StripFig(k.label, k.value, k.time?.at, toneOf(k.tone), k.delta?.let { StripDelta(it.text, it.tone) })

private fun walk(nodes: List<PvNode>, fn: (PvNode) -> Unit) {
    for (n in nodes) {
        fn(n)
        when (n) {
            is PvNode.Section -> walk(n.nodes, fn)
            is PvNode.Tabs -> n.items.forEach { walk(it.nodes, fn) }
            else -> {}
        }
    }
}

/** 插件界面的重点数字: view.kpi > 第一组 stats > 前几行带值的列表行; 提示条 (warning / danger) 是来源自己说的告警。 */
fun viewFigs(v: PluginView): ViewFigs {
    val warns = mutableListOf<StripWarn>()
    var stats: List<PvCell>? = null
    val rows = mutableListOf<PvRow>()
    var at = 0L
    walk(v.nodes) { n ->
        when (n) {
            is PvNode.Banner -> toneOf(n.tone)?.let { warns += StripWarn(n.title?.let { t -> "$t: ${n.text}" } ?: n.text, it, false) }
            is PvNode.Stats -> {
                if (stats == null) stats = n.items
                n.items.forEach { at = maxOf(at, it.time?.at ?: 0) }
            }
            is PvNode.Kv -> n.items.forEach { at = maxOf(at, it.time?.at ?: 0) }
            is PvNode.Rows -> {
                rows += n.rows.filter { it.value != null }
                n.rows.forEach { at = maxOf(at, it.time?.at ?: 0) }
            }
            else -> {}
        }
    }
    val last = at.takeIf { it > 0 }
    if (v.kpi.isNotEmpty()) return ViewFigs(v.kpi.take(MAX_KPI).map(::kpiFig), v.kpi.firstOrNull { it.spark.size > 1 }?.spark, last, warns, true)
    val fromStats = stats.orEmpty().filter { it.value != null }.take(MAX_FIGS).map(::cellFig)
    val fromRows = rows.take(MAX_FIGS - fromStats.size).map { StripFig(it.title, it.value, tone = toneOf(it.tone), delta = it.delta?.let { d -> StripDelta(d.text, d.tone) }) }
    return ViewFigs(fromStats + fromRows, rows.firstOrNull { it.spark.size > 1 }?.spark, last, warns, false)
}

fun pageDraft(m: StripMount, r: Fetched<PluginView>): StripRow {
    val base = StripRow("page:${m.plugin}:${m.id}", StripKind.Page, m.title, icon = m.icon, owns = { it.src == m.plugin })
    if (r.busy) return loading(base)
    val view = r.data
    if (r.error != null || view == null) return if (r.error != null) unreachable(base, r.error, "界面取不到") else base
    val f = viewFigs(view)
    return base.copy(figs = f.figs, spark = f.spark, at = f.at, warns = f.warns, declared = f.declared, reported = f.figs.isNotEmpty(), note = if (f.figs.isEmpty()) NOT_REPORTED else null)
}

/** 来源顺序: 主机, 其余指标, CF, GitHub, 插件空间, 插件页面; 认不出归属的事件来源排在最后, 有告警的整体置顶。 */
fun stripRows(input: StripInput, now: Long = System.currentTimeMillis()): List<StripRow> {
    val hostIds = input.hosts.map { it.subject }.toSet()
    val drafts = input.hosts.map { hostDraft(it, now) } +
        input.metrics.filterKeys { it !in hostIds }.map { (s, m) -> metricDraft(s, m, now) } +
        listOfNotNull(input.cf?.let(::cfDraft), input.github?.let(::githubDraft)) +
        input.spaces.map { spaceDraft(it.space, it.data, now, it.series) } +
        input.pages.map { pageDraft(it.mount, it.view) }
    return assemble(drafts, input.events)
}
