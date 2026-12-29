package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.HostBrief
import com.hengxin.aioa.proto.HostFilter
import com.hengxin.aioa.proto.HostVals
import com.hengxin.aioa.proto.PROBE_VERSION
import com.hengxin.aioa.proto.TrendRange
import com.hengxin.aioa.proto.WallQuery
import com.hengxin.aioa.proto.WallRow
import com.hengxin.aioa.proto.hostFace
import com.hengxin.aioa.proto.hostSummary
import com.hengxin.aioa.proto.wallView
import com.hengxin.aioa.ui.res.HostBuffer
import com.hengxin.aioa.ui.res.HostOfflineCard
import com.hengxin.aioa.ui.res.HostStatusBar
import com.hengxin.aioa.ui.res.HostTileData
import com.hengxin.aioa.ui.res.HostTileGrid
import com.hengxin.aioa.ui.res.HostTop
import com.hengxin.aioa.ui.res.HostTrendBlock
import com.hengxin.aioa.ui.res.HostUpgradeBar
import com.hengxin.aioa.ui.res.HostWallTop
import com.hengxin.hxui.*
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

// 探针样式 v3 (#167) 的安卓截图: 主机墙顶 / 砖 / 告警标, 主机详情的状态条 / 旧版探针条 / 离线处置 / 走势 (1h 6h 24h + 六张图) / 探针没报,
// 都是 app/src/pages 的真页面画法 (HostWallView.kt / HostDetailViews.kt); 数据同 Web host.harness.tsx 的六台主机, 时间钉死, 截图可复现
private const val NOW = 1_798_521_600_000L // 2026-12-29 05:20 UTC
private const val HOUR = 3_600_000L
private const val MIN = 60_000L
private const val POINTS = 1440
private const val GIB = 1024.0 * 1024 * 1024
private fun beats(bad: Boolean) = (0 until 60).joinToString("") { i -> if (bad && i > 40) "n" else if (i == 17) "r" else if (i in 30..32) "y" else "g" }

/** 截图用的一台主机: 墙上要的字段 + 详情要的字段。 */
internal data class ProbeFixture(
    val brief: HostBrief, val online: Boolean, val seen: Long, val vals: HostVals,
    val cores: Int? = null, val memTotal: Double? = null, val diskTotal: Double? = null, val avail: Double? = null, val beats: String? = null, val bootAt: Long? = null,
)

internal val PROBE_HOSTS = listOf(
    ProbeFixture(HostBrief("build-box", "build-box", "10.0.0.40", "Arch Linux", "x64", PROBE_VERSION - 5), true, NOW, HostVals(12.1, 41.8, 52.2, 1.3, 42.0, 18.0, 48.0), 12, 32 * GIB, 512 * GIB, 97.1, beats(false), NOW - 3 * HOUR),
    ProbeFixture(HostBrief("db-main", "db-main", "10.0.0.31", "Rocky 9", "x64", PROBE_VERSION), true, NOW, HostVals(91.5, 74.3, 96.8, 14.2, 5120.0, 2300.0, 71.0), 16, 64 * GIB, 1024 * GIB, 99.9, beats(false), NOW - 88 * 24 * HOUR),
    ProbeFixture(HostBrief("edge-01", "edge-01", null, "Alpine 3.20", "x64"), true, NOW, HostVals(), 2),
    ProbeFixture(HostBrief("hx-cloud", "hx-cloud", "10.0.0.12", "Ubuntu 24.04", "x64", PROBE_VERSION), true, NOW, HostVals(23.4, 61.2, 83.5, rx = 380.0, tx = 96.0), 8, 16 * GIB, 200 * GIB, 98.6, beats(false)),
    ProbeFixture(HostBrief("old-vps", "old-vps", "203.0.113.9", "CentOS 7", "x64"), true, NOW, HostVals(3.3, 63.0, 71.0), 1, 1 * GIB, 25 * GIB),
    ProbeFixture(HostBrief("nas-home", "nas-home", "192.168.1.20", "Debian 12", "arm64", PROBE_VERSION - 2), false, NOW - 3 * HOUR, HostVals(4.2, 38.0, 92.4, rx = 12.5, tx = 3.1), 4, 8 * GIB, 4096 * GIB, 91.2, beats(true)),
)

private fun host(s: String) = PROBE_HOSTS.first { it.brief.subject == s }

private fun noise(i: Int, seed: Int): Double {
    val x = sin(i * 12.9898 + seed * 78.233) * 43758.5453
    return x - kotlin.math.floor(x) - 0.5
}

/** 24 小时一分钟一点 (同探针 watch 时 history 推来的 1440 点): 日内起伏 + 噪声 + 几处尖峰, 最后一点落到卡片快照。 */
private fun curve(base: Double, amp: Double, nz: Double, target: Double, seed: Int, spikes: List<Triple<Int, Double, Double>> = emptyList(), cap: Double? = 100.0): List<Double?> {
    val raw = List(POINTS) { i ->
        val day = amp * sin(2 * PI * i / POINTS - PI / 2)
        val spike = spikes.sumOf { (at, w, h) -> h * exp(-((i - at) / w).let { it * it }) }
        base + day + nz * noise(i, seed) + spike
    }
    val gap = target - raw.last()
    return raw.mapIndexed { i, v -> min(cap ?: Double.MAX_VALUE, max(0.0, v + gap * max(0.0, 1 - (POINTS - 1 - i) / 12.0))) }
}

internal fun probeBuffer(subject: String): HostBuffer {
    val h = host(subject)
    if (!h.online || h.vals.cpu == null) return HostBuffer(emptyList(), emptyMap())
    val v = h.vals
    val ts = List(POINTS) { NOW - (POINTS - 1 - it) * MIN }
    val cpu = if (subject == "db-main") curve(40.0, 10.0, 18.0, v.cpu!!, 1, listOf(Triple(290, 10.0, 44.0), Triple(612, 7.0, 40.0), Triple(905, 14.0, 47.0), Triple(1185, 9.0, 42.0)))
    else curve(v.cpu!! * 0.9, v.cpu * 0.25, v.cpu * 0.4, v.cpu, 1, listOf(Triple(880, 9.0, 60.0)))
    val f = mutableMapOf("cpu" to cpu, "mem" to curve(v.mem!! - 4, 3.0, 2.0, v.mem, 2), "disk" to curve(v.disk!! - 0.6, 0.0, 0.1, v.disk, 3))
    v.rx?.let { f["rx"] = curve(it * 0.6, it * 0.4, it * 0.3, it, 4, cap = null) }
    v.tx?.let { f["tx"] = curve(it * 0.6, it * 0.3, it * 0.3, it, 5, cap = null) }
    v.load?.let { l -> f["load"] = cpu.map { c -> c!! / 100 * (h.cores ?: 1) * 0.95 }.let { a -> a.mapIndexed { i, x -> max(0.0, x + (l - a.last()) * max(0.0, 1 - (POINTS - 1 - i) / 9.0)) } } }
    v.temp?.let { t -> f["temp"] = cpu.map { c -> 46 + c!! * 0.24 }.let { a -> a.mapIndexed { i, x -> x + (t - a.last()) * max(0.0, 1 - (POINTS - 1 - i) / 9.0) } } }
    // 探针掉线过 40 分钟: 走势那段断开不补
    val holes = f.mapValues { (_, col) -> col.mapIndexed { i, x -> if (subject == "db-main" && i in 1300 until 1340) null else x } }
    return HostBuffer(ts, holes)
}

/** 资源站主机区: 区标题 + 墙顶 (总览, 筛选, 搜索, 排序) + 砖 (带告警标)。 */
@Composable
fun HostWallShot(start: WallQuery = WallQuery(), cardsOnly: Boolean = false) {
    var q by remember { mutableStateOf(start) }
    val rows = PROBE_HOSTS.map { WallRow(it.brief, it.online, it.vals) }
    val shown = wallView(rows, q)
    PageFrame("资源", {}) {
        SectionTitle("主机 · ${rows.size} 台", action = "添加", top = SECTION_FIRST)
        fun top(f: (HostVals) -> Double?) = rows.filter { it.online }.mapNotNull { r -> f(r.vals)?.let { HostTop(r.brief.subject, it) } }.maxByOrNull { it.kbps }
        if (!cardsOnly) HostWallTop(hostSummary(rows), q, shown.size, { q = it }, topRx = top { it.rx }, topTx = top { it.tx })
        HostTileGrid(
            shown.map { r ->
                val h = host(r.brief.subject)
                HostTileData(r.brief.subject, r.brief.hostname ?: r.brief.subject, r.online, h.seen, r.vals, r.face, r.brief.ip, r.brief.os, h.cores, h.bootAt, h.avail, h.beats)
            },
            NOW, { emptyList() }, { _, _ -> },
        )
    }
}

/** 同 App ResHostPage 的活动卡 (状态在 app/src/main, 这里按它的排法复刻): CPU 大数字 + 刻度条, 内存 / 磁盘两列, 读数行, 按钮。 */
@Composable
private fun ActivityReplica(h: ProbeFixture) {
    val v = h.vals
    fun tone(p: Double?) = p?.let { dataToneOf(it.toFloat(), 80f, 90f) } ?: DataTone.Neutral
    Card {
        BigReadout("CPU", "%.1f".format(v.cpu ?: 0.0), unit = "%", note = listOfNotNull(if ((v.cpu ?: 0.0) >= 90) "高负载" else "空闲", h.cores?.let { "$it 核" }, v.load?.let { "负载 %.1f".format(it) }).joinToString(" · "), sizeSp = DATA_VALUE_SP, tone = tone(v.cpu))
        TickMeter(listOf(TickPart(((v.cpu ?: 0.0) / 100).toFloat(), tone(v.cpu).color())), ticks = 60, height = STATUS_H, gap = STATUS_GAP)
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            listOf(Triple("内存", v.mem, h.memTotal), Triple("磁盘", v.disk, h.diskTotal)).forEach { (label, pct, total) ->
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    val g = (total ?: 0.0) / GIB
                    val used = g * (pct ?: 0.0) / 100
                    BigReadout(label, if (g >= 1024) "%.1f".format(used / 1024) else "%.1f".format(used), unit = if (g >= 1024) "/ %.1f TB".format(g / 1024) else "/ %.1f GB".format(g), note = "", sizeSp = DATA_VALUE_SP, tone = tone(pct))
                    TickMeter(listOf(TickPart(((pct ?: 0.0) / 100).toFloat(), tone(pct).color())), ticks = 30, height = 10.dp, gap = STATUS_GAP)
                }
            }
        }
        Readouts(listOf(Readout("下行", "%.1f KB/s".format(v.rx ?: 0.0)), Readout("上行", "%.1f KB/s".format(v.tx ?: 0.0)), Readout("在线率", h.avail?.let { "$it%" } ?: "-")), Modifier.padding(top = 8.dp))
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("更新探针", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "refresh-cw")
            HxButton("打开终端", {}, Modifier.weight(1f), icon = "terminal")
        }
    }
}

private fun sub(h: ProbeFixture): String = listOfNotNull(
    if (h.online) "在线" else "离线 · 3 小时前", h.brief.ip, listOfNotNull(h.brief.os, h.brief.arch).joinToString(" "), h.brief.pv?.let { "探针 v$it" } ?: "探针旧版",
).joinToString(" · ")

/**
 * 主机详情 (同 App ResHostPage 的排法): 页头, 分段, 状态条, 旧版探针条, 在线是活动卡 / 离线是离线处置卡, 走势。
 * trendsFirst: 把走势提到最上面截 (412x915 一屏装不下整页), focus 是告警标点进来要看的那张。
 */
@Composable
fun HostDetailShot(subject: String, trendsFirst: Boolean = false, focus: AlertField? = null, start: TrendRange = TrendRange.H24) {
    val h = host(subject)
    var range by remember { mutableStateOf(start) }
    val face = hostFace(h.brief, h.online, h.vals)
    val trends: @Composable () -> Unit = { HostTrendBlock(probeBuffer(subject), h.cores, h.online, h.vals.temp, range, { range = it }, focus = focus) }
    PageFrame(h.brief.hostname ?: subject, {}, sub = sub(h), action = if (h.online) PageAction("钉住终端", "pin") {} else null) {
        Tabs(listOf(TabItem("ov", "概览"), TabItem("plug", "插件")), "ov", {}, Modifier.fillMaxWidth())
        if (trendsFirst) {
            trends()
            return@PageFrame
        }
        HostStatusBar(face, h.vals, h.seen, NOW, {})
        HostUpgradeBar(h.brief.pv, h.brief.pv == null && h.brief.reported, h.online, onUpdate = {}, onCopy = {})
        if (h.online) ActivityReplica(h)
        else HostOfflineCard(h.seen, NOW, h.vals, h.seen, beats(true), h.avail, onCopy = {}, onDelete = {})
        trends()
    }
}

internal val ALERT_QUERY = WallQuery(filter = HostFilter.ALERT)
internal val DISK_QUERY = WallQuery(sort = com.hengxin.aioa.proto.HostSort.DISK)
internal val OFFLINE_QUERY = WallQuery(filter = HostFilter.OFFLINE)
