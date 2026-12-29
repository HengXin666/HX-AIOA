package com.hengxin.aioa.proto

import java.util.Locale
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// 主机墙与主机详情 (#167 探针样式 v3) 的纯逻辑, 照 Web client/web/src/ui/resources/host-model.ts 移植 (同口径同文字, HostWallTest 逐项核对):
// 告警只按最新读数 (CPU / 内存 / 磁盘 80 黄 90 红, 温度 85 红), 离线计离线不计告警, 筛选 / 搜索 / 排序, 走势切片 (每格峰值, 没点的格断开), 探针没报的读数

/** 界面切点 (#578, 与 Web HOST_POINT 同 id): 页面每块都包一层 Point(id), 插件与内部的皮按 id 包住或换掉。 */
object HostPoints {
    const val SUMMARY = "ui.res.hosts.summary"
    const val FILTER = "ui.res.hosts.filter"
    // 手机宽度只用砖, 对应 Web 卡片排法
    const val CARD = "ui.res.hosts.card"
    const val ALERT = "ui.res.hosts.alert"
    const val STATUS = "ui.res.hosts.status"
    const val OFFLINE = "ui.res.hosts.offline"
    const val UPGRADE = "ui.res.hosts.upgrade"
    const val TRENDS = "ui.res.hosts.trends"
    const val UNREPORTED = "ui.res.hosts.unreported"
}

const val USAGE_WARN = 80.0
const val USAGE_HOT = 90.0
// 温度 85°C 起算告警 (只有一档, 红); 75°C 起读数标黄
const val TEMP_HOT = 85.0
const val TEMP_WARN = 75.0
const val HOST_DASH = "-"
private const val PCT = 100.0
private const val MIN_MS = 60_000L
private const val HOUR_MIN = 60L
private const val DAY_MIN = 1440L
private const val MIN_POINTS = 3

/** 一台主机的读数 (实时推送优先, 没到时是最后快照); 字段同协议 FIELD_*。 */
data class HostVals(
    val cpu: Double? = null,
    val mem: Double? = null,
    val disk: Double? = null,
    val load: Double? = null,
    val rx: Double? = null,
    val tx: Double? = null,
    val temp: Double? = null,
) {
    operator fun get(f: AlertField): Double? = when (f) {
        AlertField.CPU -> cpu
        AlertField.MEM -> mem
        AlertField.DISK -> disk
        AlertField.TEMP -> temp
    }

    companion object {
        /** 指标点的字段表 (cpu / mem / disk / load / rx / tx / temp) -> 读数 */
        fun of(m: Map<String, Double>) = HostVals(m["cpu"], m["mem"], m["disk"], m["load"], m["rx"], m["tx"], m["temp"])
    }
}

enum class AlertField(val key: String, val label: String) {
    CPU("cpu", "CPU"), MEM("mem", "内存"), DISK("disk", "磁盘"), TEMP("temp", "温度");

    companion object {
        fun of(key: String?): AlertField? = entries.firstOrNull { it.key == key }
    }
}

data class HostAlert(val field: AlertField, val value: Double, val hot: Boolean)

enum class ProbeKind { CURRENT, STALE, LEGACY, UNKNOWN }

data class ProbeFace(val kind: ProbeKind, val text: String)

enum class HostState { ONLINE, OFFLINE, EMPTY }

data class HostFace(val state: HostState, val probe: ProbeFace, val alerts: List<HostAlert>) {
    /** 有红色告警 */
    val hot: Boolean get() = alerts.any { it.hot }
    /** 旧版探针 = 可更新 + 不认远程更新的早期探针 */
    val old: Boolean get() = probe.kind == ProbeKind.STALE || probe.kind == ProbeKind.LEGACY
}

/** 墙上一台主机要的字段 (同协议 HostCard 的 subject 与 info); reported: 探针报过主机信息 (Web isLegacy 的 Object.keys(info).length > 0) */
data class HostBrief(
    val subject: String,
    val hostname: String? = null,
    val ip: String? = null,
    val os: String? = null,
    val arch: String? = null,
    val pv: Int? = null,
    val reported: Boolean = hostname != null || ip != null || os != null || arch != null || pv != null,
    val bootAt: Long? = null,
)

/** 探针版本: 最新写 "v18", 旧版写 "v13 可更新", 还不报版本的早期探针写 "旧版探针", 还没报过主机信息写 "-" */
fun probeOf(pv: Int?, reported: Boolean): ProbeFace = when {
    pv != null && pv < PROBE_VERSION -> ProbeFace(ProbeKind.STALE, "v$pv 可更新")
    pv == null && reported -> ProbeFace(ProbeKind.LEGACY, "旧版探针")
    pv == null -> ProbeFace(ProbeKind.UNKNOWN, HOST_DASH)
    else -> ProbeFace(ProbeKind.CURRENT, "v$pv")
}

private val USAGE_FIELDS = listOf(AlertField.CPU, AlertField.MEM, AlertField.DISK)

/** 只按最新读数算的当前告警: CPU / 内存 / 磁盘 >= 80 黄, >= 90 红; 温度 >= 85 红。红的在前, 同档按读数从高到低 */
fun alertsOf(v: HostVals): List<HostAlert> {
    val out = mutableListOf<HostAlert>()
    for (f in USAGE_FIELDS) {
        val pct = v[f] ?: continue
        if (pct >= USAGE_WARN) out += HostAlert(f, pct, pct >= USAGE_HOT)
    }
    v.temp?.let { if (it >= TEMP_HOT) out += HostAlert(AlertField.TEMP, it, true) }
    return out.sortedWith(compareByDescending<HostAlert> { it.hot }.thenByDescending { it.value })
}

private fun fixed1(v: Double) = String.format(Locale.US, "%.1f", v)

/** 告警一项的文字: "磁盘 96.8%" / "温度 88.0°C" */
fun alertText(a: HostAlert): String = "${a.field.label} ${fixed1(a.value)}${if (a.field == AlertField.TEMP) "°C" else "%"}"

/** 用量百分比一位小数, 没值 "-" */
fun pctOf(v: Double?): String = v?.let { "${fixed1(it)}%" } ?: HOST_DASH

/** 一台主机的状态: 在线 / 离线 / 在线但还没有指标; 告警只看在线主机 (离线的读数是旧快照, 计进离线不计告警) */
fun hostFace(pv: Int?, reported: Boolean, online: Boolean, v: HostVals): HostFace {
    val empty = USAGE_FIELDS.all { v[it] == null }
    val state = when {
        !online -> HostState.OFFLINE
        empty -> HostState.EMPTY
        else -> HostState.ONLINE
    }
    return HostFace(state, probeOf(pv, reported), if (state == HostState.ONLINE) alertsOf(v) else emptyList())
}

fun hostFace(b: HostBrief, online: Boolean, v: HostVals) = hostFace(b.pv, b.reported, online, v)

/** 离线多久: "刚刚" / "12 分钟" / "3 小时" / "2 天" */
fun sinceOf(at: Long, now: Long): String {
    val m = max(0L, (now - at) / MIN_MS)
    return when {
        m < 1 -> "刚刚"
        m < HOUR_MIN -> "$m 分钟"
        m < DAY_MIN -> "${m / HOUR_MIN} 小时"
        else -> "${m / DAY_MIN} 天"
    }
}

/** 墙上一行: 主机, 在线, 读数。 */
data class WallRow(val brief: HostBrief, val online: Boolean, val vals: HostVals) {
    val face: HostFace get() = hostFace(brief, online, vals)
}

data class HostSum(val total: Int, val online: Int, val offline: Int, val alerts: Int, val hot: Int, val old: Int, val rx: Double, val tx: Double)

/** 主机墙顶部汇总: 告警 = 有告警的在线主机 (hot 是其中有红色的), 旧版 = 可更新 + 早期探针, 网络 = 在线主机的速率合计 (KB/s) */
fun hostSummary(rows: List<WallRow>): HostSum {
    var online = 0
    var alerts = 0
    var hot = 0
    var old = 0
    var rx = 0.0
    var tx = 0.0
    for (r in rows) {
        val f = r.face
        if (f.old) old++
        if (!r.online) continue
        online++
        if (f.alerts.isNotEmpty()) alerts++
        if (f.hot) hot++
        rx += r.vals.rx ?: 0.0
        tx += r.vals.tx ?: 0.0
    }
    return HostSum(rows.size, online, rows.size - online, alerts, hot, old, rx, tx)
}

enum class HostFilter(val label: String) { ALERT("告警"), OFFLINE("离线"), OLD("旧版") }

/** 排序; short 是分段里的字 (手机宽度), label 同 Web SORT_LABEL */
/** 排序项 (#34257 按 dstatus 首页图, 与 Web HOST_SORTS 同序同名): 图里没数据的 (开机以来流量 / 到期 / 延迟 / 丢包率 / 剩余流量 / 今日流量) 不做 */
enum class HostSort(val label: String) {
    DEFAULT("默认排序"), NAME("名称"), UPTIME("在线时间"), CPU("CPU使用率"), MEM("内存使用率"), DISK("硬盘使用率"), RX("下载速度"), TX("上传速度"),
}

/** asc: 从低到高 (默认从高到低; 名称默认 A → Z) */
data class WallQuery(val filter: HostFilter? = null, val sort: HostSort = HostSort.DEFAULT, val q: String = "", val asc: Boolean = false)

fun matchFilter(f: HostFace, filter: HostFilter?): Boolean = when (filter) {
    HostFilter.ALERT -> f.alerts.isNotEmpty()
    HostFilter.OFFLINE -> f.state == HostState.OFFLINE
    HostFilter.OLD -> f.old
    null -> true
}

private val SPACES = Regex("\\s+")

/** 搜索: 按空格分词, 每个词都要出现在 探针名 / 主机名 / IP / 系统 里 (不分大小写) */
fun matchQuery(b: HostBrief, q: String): Boolean {
    val words = q.lowercase().split(SPACES).filter { it.isNotEmpty() }
    if (words.isEmpty()) return true
    val hay = listOfNotNull(b.subject, b.hostname, b.ip, b.os, b.arch).joinToString(" ").lowercase()
    return words.all { hay.contains(it) }
}

private fun sortVal(r: WallRow, s: HostSort): Double? = when (s) {
    HostSort.CPU -> r.vals.cpu
    HostSort.MEM -> r.vals.mem
    HostSort.DISK -> r.vals.disk
    HostSort.RX -> r.vals.rx
    HostSort.TX -> r.vals.tx
    HostSort.UPTIME -> r.brief.bootAt?.let { -it.toDouble() }
    else -> null
}

/** 排序: 在线的总在前 (离线的读数是旧快照), 同组按所选项从高到低 (asc 反过来), 没读数的排最后; 名称 A → Z (asc 反过来); 默认保持传入顺序 */
fun sortHosts(rows: List<WallRow>, sort: HostSort, asc: Boolean = false): List<WallRow> = when (sort) {
    HostSort.DEFAULT -> rows.toList()
    HostSort.NAME -> rows.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it: WallRow -> it.brief.subject }.let { if (asc) it.reversed() else it })
    else -> rows.sortedWith { a, b ->
        if (a.online != b.online) return@sortedWith if (a.online) -1 else 1
        val x = sortVal(a, sort)
        val y = sortVal(b, sort)
        when {
            x == null || y == null -> if (x == y) 0 else if (x == null) 1 else -1
            asc -> x.compareTo(y)
            else -> y.compareTo(x)
        }
    }
}

/** 墙上要画的主机: 先搜索再筛选再排序 */
fun wallView(rows: List<WallRow>, w: WallQuery): List<WallRow> =
    sortHosts(rows.filter { matchQuery(it.brief, w.q) && matchFilter(it.face, w.filter) }, w.sort, w.asc)

/** IP 是 v4 还是 v6 (卡头的 IPv4 / IPv6 标, 同 Web ipFamily); 没报 IP 时 null */
fun ipFamily(ip: String?): String? = when {
    ip.isNullOrEmpty() -> null
    ip.contains(':') -> "IPv6"
    else -> "IPv4"
}

/** 网速 KB/s -> (读数, 单位), dstatus 卡片的 Mbps 写法 (同 Web mbpsOf): 不到 1 Mbps 写 Kbps */
fun mbpsOf(kbps: Double?): Pair<String, String> {
    if (kbps == null) return HOST_DASH to ""
    val kbit = kbps * KIB * 8 / 1000
    return if (kbit >= 1000) String.format(Locale.US, "%.2f", kbit / 1000) to "Mbps" else String.format(Locale.US, if (kbit >= 100) "%.0f" else "%.1f", kbit) to "Kbps"
}

/** 负载占核数的百分比 (负载格的细条, 同 Web loadPct) */
fun loadPct(load: Double?, cores: Int?): Double? = if (load == null || cores == null || cores <= 0) null else min(100.0, load * 100 / cores)

/** 卡脚的已运行 (同 Web upShort): 满一天 "51天", 不满 "3小时" / "12分"; 没开机时间 "-" */
fun upShort(bootAt: Long?, now: Long): String {
    if (bootAt == null) return HOST_DASH
    val m = max(0L, (now - bootAt) / MIN_MS)
    return when {
        m >= DAY_MIN -> "${m / DAY_MIN}天"
        m >= HOUR_MIN -> "${m / HOUR_MIN}小时"
        else -> "${m}分"
    }
}

/** 字节 -> "12.3 GB" 这样的一位小数 */
fun bytesOf(n: Double): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var v = n
    var i = 0
    while (v >= KIB && i < units.size - 1) {
        v /= KIB
        i++
    }
    return "${if (i == 0) Math.round(v).toString() else fixed1(v)} ${units[i]}"
}

private const val KIB = 1024.0

/** KB/s -> "1.2 MB/s"; 没值给 "-" */
fun rateOf(kbps: Double?): String = kbps?.let { "${bytesOf(it * KIB)}/s" } ?: HOST_DASH

/** 网速图与读数的短写法: 到 1 MB/s 起写 "1.2M/s", 否则 "380.0K/s" (同 Web ProbeCard rate) */
fun rateShort(kbps: Double?): String = when {
    kbps == null -> HOST_DASH
    kbps >= KIB -> "${fixed1(kbps / KIB)}M/s"
    else -> "${fixed1(kbps)}K/s"
}

// 走势: 探针在 watch 时把最近 1440 个一分钟点一次推来 (history), 之后每几秒追加实时点; 这里只切这一份缓冲, 不另取数据
enum class TrendRange(val ms: Long, val text: String, val label: String) {
    H1(60 * MIN_MS, "1h", "1 小时"), H6(360 * MIN_MS, "6h", "6 小时"), H24(1440 * MIN_MS, "24h", "24 小时"),
}

// 一张图最多这么多格; 每格至少一分钟
const val TREND_SLOTS = 240

data class TrendPoint(val t: Long, val v: Double?)

/** 把缓冲切到最近 rangeMs (以最后一点为终点), 按等长时间格聚合, 每格取峰值; 没有点的格给 null (图上断开, 不补数), 早于第一点的部分不画 */
fun sliceRange(ts: List<Long>, values: List<Double?>, rangeMs: Long, slots: Int = TREND_SLOTS): List<TrendPoint> {
    val end = ts.lastOrNull() ?: return emptyList()
    val slot = max(MIN_MS.toDouble(), rangeMs.toDouble() / slots)
    val n = ceil(rangeMs / slot).toInt()
    val start = end - n * slot
    val peak = arrayOfNulls<Double>(n)
    var first = n
    for (i in ts.indices) {
        val t = ts[i]
        val v = values.getOrNull(i)
        if (t <= start || v == null || !v.isFinite()) continue
        val k = min(n - 1, floor((t - start - 1) / slot).toInt())
        peak[k] = peak[k]?.let { max(it, v) } ?: v
        first = min(first, k)
    }
    return (first until n).map { k -> TrendPoint((start + (k + 1) * slot).toLong(), peak[k]) }
}

/** 缓冲里这个字段有数据的时长 (毫秒), 用来写 "探针只给了最近 2 小时" */
fun spanOf(ts: List<Long>, values: List<Double?>): Long {
    var lo: Long? = null
    var hi: Long? = null
    for (i in ts.indices) if (values.getOrNull(i)?.isFinite() == true) {
        if (lo == null) lo = ts[i]
        hi = ts[i]
    }
    return if (lo == null || hi == null) 0 else hi - lo
}

data class TrendSum(val last: Double, val avg: Double, val peak: Double, val low: Double)

/** 走势摘要; 有效点不够 3 个时没有 */
fun trendOf(values: List<Double?>): TrendSum? {
    val v = values.filterNotNull().filter { it.isFinite() }
    if (v.size < MIN_POINTS) return null
    return TrendSum(v.last(), v.average(), v.max(), v.min())
}

/** "2 小时" / "35 分钟" (探针给的数据比所选范围短时的说明) */
fun spanText(ms: Long): String = if (ms >= 90 * MIN_MS) "${Math.round(ms / (60.0 * MIN_MS))} 小时" else "${max(1L, Math.round(ms / MIN_MS.toDouble()))} 分钟"

private val TOPS = listOf(2.0, 4.0, 8.0, 12.0, 16.0, 20.0)

/** 不是占比的图的上限: 取 2 / 4 / 8 / 12 / 16 / 20 × 10^k 里刚好盖住峰值的 (四等分后刻度都是整数) */
fun niceTop(peak: Double): Double {
    if (!(peak > 0)) return 1.0
    val mag = 10.0.pow(floor(log10(peak)))
    for (m in listOf(mag / 10, mag)) for (t in TOPS) if (t * m >= peak) return t * m
    return 20 * mag
}

// 探针协议里没有的读数: 页面写一行 "探针没报", 不拿别的数凑
val UNREPORTED = listOf("累计流量", "swap", "多磁盘", "load5 / load15")

/** 探针没报的读数: 协议里本来就没有的 + 这台没报过的温度 */
fun unreportedOf(hasTemp: Boolean): List<String> = UNREPORTED + if (hasTemp) emptyList() else listOf("温度")

/** 已运行多久: "3 天 4 小时" / "5 小时 12 分" / "8 分" (同 Web uptimeOf) */
fun uptimeOf(bootAt: Long, now: Long): String {
    val m = max(0L, (now - bootAt) / MIN_MS)
    val d = m / DAY_MIN
    val h = m % DAY_MIN / HOUR_MIN
    return when {
        d > 0 -> "$d 天 $h 小时"
        h > 0 -> "$h 小时 ${m % HOUR_MIN} 分"
        else -> "$m 分"
    }
}

/** 心跳串的计数 (g 正常 / y 延迟大 / r 失联 / 其余无数据) */
data class BeatCount(val up: Int, val slow: Int, val down: Int, val none: Int) {
    /** 服务端给了 avail 用它, 否则按有数据的格子算 */
    fun upPct(avail: Double?): Double? = avail ?: (up + slow + down).takeIf { it > 0 }?.let { up * PCT / it }

    companion object {
        fun of(beats: String?): BeatCount {
            val s = beats.orEmpty()
            val up = s.count { it == 'g' }
            val slow = s.count { it == 'y' }
            val down = s.count { it == 'r' }
            return BeatCount(up, slow, down, s.length - up - slow - down)
        }
    }
}

/** 资源页路径里的主机详情 (同 Web 路由 #/res/hosts/<探针名>[/<cpu|mem|disk|temp>]): 探针名与要定位的走势; 不是主机详情给 null */
data class HostLink(val subject: String, val focus: AlertField?)

fun hostLinkOf(path: List<String>): HostLink? {
    if (path.size !in 2..3 || path[0] != "hosts" || path[1].isBlank()) return null
    return HostLink(path[1], AlertField.of(path.getOrNull(2)))
}
