package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.RankBars
import com.hengxin.aioa.kit.RankItem
import com.hengxin.aioa.kit.Readout
import com.hengxin.aioa.kit.Readouts
import com.hengxin.aioa.kit.StackBars
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.chartPalette
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Readout
import com.hengxin.aioa.kit.Readouts
import com.hengxin.aioa.kit.StackBars
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

// CF 总览 (布局 v2 数据卡): 按根域名看流量, 展开看域名下的服务; Worker 单独一组。数据服务端缓存 5 分钟。
private const val PATH = "api/v1/cf/zones"
private const val RANGE_DAY = "1d"
private const val RANGE_WEEK = "7d"
private const val HOSTS_SHOWN = 12
private const val US_PER_MS = 1000.0
private const val ORIGIN = "源站"
private const val PCT_SCALE = 100f
// 单个站点占到每日额度的这个比例就标红
private const val QUOTA_WARN = 0.5f
private val STATUS_ORDER = listOf("2xx", "3xx", "4xx", "5xx")

private class Point(val req: Long, val cached: Long, val threats: Long)
private class Host(val host: String, val req: Long, val err: Long, val bytes: Long, val service: String?)
private class Zone(
    val name: String, val req: Long, val cached: Long, val bytes: Long, val threats: Long,
    val status: Map<String, Long>, val countries: List<Pair<String, Long>>, val series: List<Point>, val hosts: List<Host>,
    // 近 24 小时落到 Worker 的请求; 服务端没有主机名数据时为 null
    val workerReq: Long?,
)
private class Worker(val name: String, val req: Long, val err: Long, val cpuP50: Double, val cpuP99: Double, val hosts: List<String>)

private fun JSONArray?.objs(): List<JSONObject> = this?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

// 同一主机带端口 (aioa.x:443) 的并进主机名
private fun hosts(a: JSONArray?): List<Host> = a.objs()
    .groupBy { it.optString("host").substringBefore(':') }
    .map { (h, rows) ->
        val svc = rows.firstNotNullOfOrNull { r -> r.optJSONObject("service")?.let { (if (it.optString("kind") == "pages") "Pages " else "Worker ") + it.optString("name") } }
        Host(h, rows.sumOf { it.optLong("req") }, rows.sumOf { it.optLong("err") }, rows.sumOf { it.optLong("bytes") }, svc)
    }
    .sortedByDescending { it.req }

private fun zone(o: JSONObject) = Zone(
    o.optString("name"), o.optLong("req"), o.optLong("cached"), o.optLong("bytes"), o.optLong("threats"),
    o.optJSONObject("status")?.let { s -> s.keys().asSequence().associateWith { s.optLong(it) } }.orEmpty(),
    o.optJSONArray("countries").objs().map { it.optString("name") to it.optLong("req") },
    o.optJSONArray("series").objs().map { Point(it.optLong("req"), it.optLong("cached"), it.optLong("threats")) },
    hosts(o.optJSONArray("hosts")),
    if (o.has("workerReq")) o.optLong("workerReq") else null,
)

private fun worker(o: JSONObject) = Worker(
    o.optString("name"), o.optLong("req"), o.optLong("err"), o.optDouble("cpuP50", 0.0), o.optDouble("cpuP99", 0.0),
    o.optJSONArray("hosts")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty(),
)

private fun count(v: Long): String = when {
    v >= 1_000_000 -> String.format(Locale.US, "%.1fM", v / 1e6)
    v >= 10_000 -> String.format(Locale.US, "%.1fk", v / 1e3)
    else -> String.format(Locale.US, "%,d", v)
}

private fun size(v: Long): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var x = v.toDouble()
    var i = 0
    while (x >= 1024 && i < units.lastIndex) { x /= 1024; i++ }
    return if (i == 0) "$v B" else String.format(Locale.US, "%.1f %s", x, units[i])
}

private fun pct(part: Long, all: Long) = if (all > 0) "${part * 100 / all}%" else "-"

@Composable
private fun statusColor(k: String): Color {
    val c = Aioa.colors
    return when (k) {
        "2xx" -> c.success
        "3xx" -> c.accent
        "4xx" -> c.warning
        "5xx" -> c.danger
        else -> c.border
    }
}

/** CF 页里的总览部分: 时间切换, 全账号四个数, 各根域名卡片, Worker 列表。 */
@Composable
fun CfZonesSection() {
    var range by rememberSaveable { mutableStateOf(RANGE_DAY) }
    // 每个时间范围各存一份: 切换时直接显示上次的, 不闪 "加载中"
    val data = rememberCached("cf-zones-$range", PATH, mapOf("range" to range))
    val body = data.body
    val error = if (body == null) data.error else ""
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Chip("24 小时", range == RANGE_DAY) { range = RANGE_DAY }
        Chip("7 天", range == RANGE_WEEK) { range = RANGE_WEEK }
    }
    val b = body
    when {
        error.isNotEmpty() -> SettingsGroup { NoteRow(error, c.danger) }
        b == null -> SettingsGroup { NoteRow("加载中...") }
        !b.optBoolean("configured") -> Unit
        else -> {
            val zones = b.optJSONArray("zones").objs().map(::zone)
            val workers = b.optJSONArray("workers").objs().map(::worker)
            if (data.stale) SettingsGroup { NoteRow("刷新失败, 显示的是上次的数据: ${data.error}", c.warning) }
            Totals(zones)
            val limit = b.optLong("workerDayLimit")
            zones.filter { it.req > 0 }.forEach { ZoneCard(it, range, limit) }
            val idle = zones.filter { it.req == 0L }.joinToString(", ") { it.name }
            if (idle.isNotEmpty()) SettingsGroup { NoteRow("没有流量: $idle") }
            if (workers.isNotEmpty()) WorkerGroup(workers)
            val noSvc = zones.all { z -> z.hosts.all { it.service == null } }
            if (noSvc) SettingsGroup(footer = "给 CF token 加上 账户 · Workers 脚本 · 读取 和 账户 · Cloudflare Pages · 读取, 域名后面就会标出挂的是哪个服务。") {
                NoteRow("还看不到域名对应的服务", c.textSecondary)
            }
        }
    }
}

/** 全账号四个数 (活动卡的等宽读数行)。 */
@Composable
private fun Totals(zones: List<Zone>) {
    val req = zones.sumOf { it.req }
    SettingsGroup("全部域名") {
        Readouts(
            listOf(
                Readout("请求", count(req)), Readout("流量", size(zones.sumOf { it.bytes })),
                Readout("缓存命中", pct(zones.sumOf { it.cached }, req)), Readout("拦截威胁", count(zones.sumOf { it.threats })),
            ),
            Modifier.padding(16.dp),
        )
    }
}

/**
 * 一个根域名 (数据卡, refs/grok-cards.png): 大数字是请求数, 胶囊是缓存命中, 右边堆叠柱 (缓存命中 / 回源) 只亮当前时段;
 * 下面状态码刻度条; 点卡片展开主机名与来源国家 (MetaRow, 行尾小刻度条是占最大值的比例)。
 */
@Composable
private fun ZoneCard(z: Zone, range: String, workerLimit: Long) {
    val c = Aioa.colors
    val pal = chartPalette()
    var open by remember { mutableStateOf(false) }
    val share = z.workerReq?.takeIf { it > 0 && workerLimit > 0 }?.let { it.toFloat() / workerLimit }
    DataCard(
        "globe", z.name, count(z.req), unit = "请求", meta = if (range == RANGE_DAY) "24 小时 · 每小时" else "7 天 · 每天",
        delta = "缓存 ${pct(z.cached, z.req)}", deltaTone = c.textSecondary,
        caption = listOfNotNull(
            "${size(z.bytes)} · 威胁 ${count(z.threats)}",
            share?.let { "Worker 占额度 ${String.format(Locale.US, "%.1f", it * PCT_SCALE)}%" },
        ).joinToString(" · "),
        accent = if (share != null && share >= QUOTA_WARN) c.danger else pal.primary, onClick = { open = !open },
    ) { tint ->
        StackBars(z.series.map { listOf(it.cached.toFloat(), (it.req - it.cached).coerceAtLeast(0L).toFloat()) }, listOf(tint, tint.copy(alpha = HALF)), fmt = { count(it.toLong()) })
    }
    StatusMeter(z.status)
    if (open) {
        HostList(z.hosts)
        if (z.countries.isNotEmpty()) SettingsGroup("来源国家/地区") {
            val top = z.countries.first().second.coerceAtLeast(1)
            z.countries.forEach { (name, n) -> BarRow(name, n.toFloat() / top, count(n), c.accent, icon = "globe") }
        }
    }
}

private const val HALF = 0.45f
private const val STATUS_TICKS = 48

/** 状态码占比: 分段刻度条 + 图例 (活动卡排法)。 */
@Composable
private fun StatusMeter(status: Map<String, Long>) {
    val all = status.values.sum().coerceAtLeast(1).toFloat()
    val keys = STATUS_ORDER + status.keys.filter { it !in STATUS_ORDER }
    val parts = keys.mapNotNull { k -> status[k]?.takeIf { it > 0 }?.let { TickPart(it / all, statusColor(k), k) } }
    if (parts.isEmpty()) return
    Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        TickMeter(parts, ticks = STATUS_TICKS, height = 12.dp)
        TickLegend(parts)
    }
}

/** 一行一条 (布局 v2 MetaRow): 名字, 小字说明, 数值, 行尾一根短刻度条 (占最大值的比例)。 */
@Composable
private fun BarRow(label: String, ratio: Float, value: String, color: Color, sub: String? = null, subColor: Color? = null, icon: String = "server") {
    val c = Aioa.colors
    MetaRow(
        label, sub.orEmpty(), value = value, valueColor = subColor ?: c.text, metaColor = subColor ?: c.textSecondary,
        lead = { GlassGlyph(icon, subColor ?: c.text) },
        end = { TickMeter(listOf(TickPart(ratio.coerceIn(0.02f, 1f), color)), Modifier.width(BAR_W), ticks = BAR_TICKS, height = 12.dp) },
    )
}

private val BAR_W = 44.dp
private const val BAR_TICKS = 8

/** 主机名排行: 条长是请求数, 标出挂的服务, 5xx 多的标红。 */
@Composable
private fun HostList(hosts: List<Host>) {
    val c = Aioa.colors
    var all by remember { mutableStateOf(false) }
    val top = (hosts.firstOrNull()?.req ?: 0L).coerceAtLeast(1L)
    // 能读到服务列表时, 没对上 Worker/Pages 的就是代理到源站 (隧道/服务器)
    val known = hosts.any { it.service != null }
    SettingsGroup("主机名 (近 24 小时)") {
        (if (all) hosts else hosts.take(HOSTS_SHOWN)).forEach { h ->
            val bad = h.req > 0 && h.err * 10 >= h.req
            val sub = listOfNotNull(h.service ?: if (known) ORIGIN else null, if (h.err > 0) "5xx ${pct(h.err, h.req)}" else null).joinToString(" · ").ifEmpty { null }
            BarRow(h.host, h.req.toFloat() / top, count(h.req), if (bad) c.danger else c.accent, sub, if (bad) c.danger else null)
        }
        if (hosts.size > HOSTS_SHOWN) MetaRow(if (all) "收起" else "显示全部 ${hosts.size} 个", lead = { GlassGlyph(if (all) "chevron-up" else "chevron-down") }, onClick = { all = !all })
    }
}

/** Worker: MetaRow, 次行 CPU 中位 / P99 与挂的域名, 右侧请求数, 行尾刻度条。 */
@Composable
private fun WorkerGroup(workers: List<Worker>) {
    val c = Aioa.colors
    val top = (workers.maxOfOrNull { it.req } ?: 0L).coerceAtLeast(1L)
    SettingsGroup("Worker", footer = "CPU 为单次请求的 CPU 时间, 中位 / P99。免费计划单次上限 10 ms。") {
        workers.forEach { w ->
            val sub = buildString {
                append(String.format(Locale.US, "CPU %.1f / %.1f ms", w.cpuP50 / US_PER_MS, w.cpuP99 / US_PER_MS))
                if (w.err > 0) append(" · 错误 ${pct(w.err, w.req)}")
                // 挂的域名列出来 (#139)
                if (w.hosts.isNotEmpty()) append(" · " + w.hosts.joinToString(", "))
            }
            BarRow(w.name, w.req.toFloat() / top, count(w.req), if (w.err > 0) c.danger else c.accent, sub, if (w.err > 0) c.danger else null, icon = "cpu")
        }
    }
}
