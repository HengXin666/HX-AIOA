package com.hengxin.aioa.ui.res

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.BeatCount
import com.hengxin.aioa.proto.HOST_DASH
import com.hengxin.aioa.proto.HostFace
import com.hengxin.aioa.proto.HostPoints
import com.hengxin.aioa.proto.HostState
import com.hengxin.aioa.proto.HostVals
import com.hengxin.aioa.proto.PROBE_VERSION
import com.hengxin.aioa.proto.TEMP_HOT
import com.hengxin.aioa.proto.TrendRange
import com.hengxin.aioa.proto.USAGE_HOT
import com.hengxin.aioa.proto.USAGE_WARN
import com.hengxin.aioa.proto.niceTop
import com.hengxin.aioa.proto.pctOf
import com.hengxin.aioa.proto.rateShort
import com.hengxin.aioa.proto.sinceOf
import com.hengxin.aioa.proto.sliceRange
import com.hengxin.aioa.proto.spanOf
import com.hengxin.aioa.proto.spanText
import com.hengxin.aioa.proto.trendOf
import com.hengxin.aioa.proto.unreportedOf
import com.hengxin.hxui.AdaptiveGrid
import com.hengxin.hxui.AreaSeries
import com.hengxin.hxui.AreaTrend
import com.hengxin.hxui.DataTone
import com.hengxin.hxui.StatTrendCard
import com.hengxin.hxui.stillInk
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.hxui.CellStatus
import com.hengxin.hxui.ChartRef
import com.hengxin.hxui.ChartTick
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Point
import com.hengxin.hxui.SoftTag
import com.hengxin.hxui.StatusCells
import com.hengxin.hxui.StatusLegend
import com.hengxin.hxui.Text
import com.hengxin.hxui.focusRing
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.max

// 主机详情 (#167 探针样式 v3, 对照 Web HostStatus / HostCharts): 状态条, 旧版探针条, 离线处置卡, 走势 (1h / 6h / 24h 切同一份缓冲, 六张图), 探针没报一行。
// App (ResHostPage) 与桌面截图共用这一份画法; 告警只按最新读数 (与主机墙同一个 hostFace), 离线只写探针真报过的东西, 不拿别的数凑
private const val MIN_MS = 60_000L
private const val KIB_D = 1024.0
private const val LOAD_HEAD = 1.2
private const val PCT_TOP = 100f
private const val TEMP_FLOOR = 100.0
private const val TEN = 10.0
private val CHART_H = 150.dp
private val CHART_MIN = 300.dp
private val LEGEND_W = 14.dp
// 心跳串的字: 正常 / 延迟大 / 失联 / 没有数据 (同 ResHostTrends)
private val BEAT_CELLS = mapOf('g' to CellStatus.Up, 'y' to CellStatus.Degraded, 'r' to CellStatus.Down)

private fun fmt(pattern: String, ts: Long) = SimpleDateFormat(pattern, Locale.CHINA).format(Date(ts))
private fun shortTime(ts: Long) = fmt("MM/dd HH:mm", ts)
private fun f1(v: Double) = String.format(Locale.US, "%.1f", v)

/** 状态条 (切点 ui.res.hosts.status): 当前告警 (点某一项定位到那张走势) / 无告警 / 离线多久 / 在线还没读数。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HostStatusBar(face: HostFace, v: HostVals, seen: Long, now: Long, onAlert: (AlertField) -> Unit, modifier: Modifier = Modifier) {
    Point(HostPoints.STATUS) {
        when {
            face.state == HostState.OFFLINE -> KitNotice("最后在线 ${shortTime(seen)} · 下面的读数是最后一次快照, 不算告警", KitTone.Muted, modifier, title = "离线 ${sinceOf(seen, now)}", icon = "wifi-off")
            face.state == HostState.EMPTY -> KitNotice("等探针首次推送; 早期探针可能不报指标, 更新后就有", KitTone.Primary, modifier, title = "在线, 还没有读数", icon = "clock")
            face.alerts.isNotEmpty() -> KitNotice(
                "按最新读数: 80% 起黄, 90% 起红, 温度 85°C 起; 点某一项看它的走势", if (face.hot) KitTone.Danger else KitTone.Warning, modifier,
                title = "当前 ${face.alerts.size} 项告警", icon = "alert-triangle",
            ) { HostAlertChip(face, seen, now, { f -> f?.let(onAlert) }) }
            else -> KitNotice("CPU ${pctOf(v.cpu)} · 内存 ${pctOf(v.mem)} · 磁盘 ${pctOf(v.disk)}, 都在 80% 以下", KitTone.Success, modifier, title = "无告警", icon = "circle-check")
        }
    }
}

/**
 * 旧版探针条 (切点 ui.res.hosts.upgrade, 状态条下面): 当前与最新版本; 主账号才有动作: 在线的可更新探针 一键更新 (同主机菜单的 更新探针),
 * 早期探针或离线时只能复制更新命令到那台机器上跑; running 是这台在一键更新里的阶段 (同提示条的写法)。不是旧版不画。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HostUpgradeBar(pv: Int?, legacy: Boolean, online: Boolean, onUpdate: (() -> Unit)?, onCopy: (() -> Unit)?, modifier: Modifier = Modifier, running: String? = null) {
    val stale = pv != null && pv < PROBE_VERSION
    if (!legacy && !stale) return
    val how = when {
        legacy -> "早期探针不认远程更新, 要在那台机器上跑一次更新命令"
        online -> "新版先在旁边下载并自检, 通过才切换, 失败保留旧版; 切换时探针重启几秒"
        else -> "主机离线, 上线后才能一键更新; 也可以在那台机器上用安装时的同一用户跑一次更新命令"
    }
    val now = if (legacy) "早期探针 (不报版本)" else "v$pv"
    val acts = onCopy != null || (onUpdate != null && !legacy && online)
    Point(HostPoints.UPGRADE) {
        KitNotice(how, KitTone.Warning, modifier, title = "旧版探针 $now · 最新 v$PROBE_VERSION", icon = "arrow-up", action = if (!acts && running == null) null else ({
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                running?.let { SoftTag(it, Aioa.colors.accent) }
                onCopy?.let { HxButton("复制更新命令", it, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy") }
                if (!legacy && online) onUpdate?.let { HxButton("一键更新", it, size = HxButtonSize.Sm, icon = "refresh-cw") }
            }
        }))
    }
}

/** 心跳格: 正常 / 延迟大 / 失联 / 无数据。 */
fun beatCells(beats: String?): List<CellStatus> = beats.orEmpty().map { BEAT_CELLS[it] ?: CellStatus.NoData }

/**
 * 离线处置 (切点 ui.res.hosts.offline, 离线时换掉活动卡): 离线多久, 最后在线, 最后快照, 24 小时心跳; 主账号才有 复制重装命令 / 删除主机。
 * last 是卡片里最后一次快照的读数 (lastTs 上报时刻), beats 是已按现在挪好的心跳串。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HostOfflineCard(seen: Long, now: Long, last: HostVals?, lastTs: Long?, beats: String?, avail: Double?, onCopy: (() -> Unit)?, onDelete: (() -> Unit)?, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val snap = last?.let { v ->
        listOfNotNull(
            v.cpu?.let { "CPU ${pctOf(it)}" },
            v.mem?.let { "内存 ${pctOf(it)}" },
            v.disk?.let { "磁盘 ${pctOf(it)}" },
            if (v.rx != null || v.tx != null) "↓ ${rateShort(v.rx)}  ↑ ${rateShort(v.tx)}" else null,
        )
    }.orEmpty()
    Point(HostPoints.OFFLINE) {
        KitBlock("离线处置", modifier, icon = "wifi-off", flush = true) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Paragraph("机器关机, 断网或探针进程退出都会离线; 机器还在就跑一次重装命令, 不要了就删除", c.textSecondary, 12)
                if (onCopy != null || onDelete != null) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    onCopy?.let { HxButton("复制重装命令", it, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy") }
                    onDelete?.let { HxButton("删除主机", it, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm, icon = "trash-2") }
                }
            }
            KitRow("离线多久", value = sinceOf(seen, now))
            KitRow("最后在线", value = fmt("yyyy/MM/dd HH:mm:ss", seen))
            KitRow("最后快照", sub = if (snap.isEmpty()) HOST_DASH else snap.joinToString(" · "), status = lastTs?.let { "${shortTime(it)} 上报" } ?: "探针没留下快照", subLines = 2)
            val cells = beatCells(beats)
            if (cells.isNotEmpty()) Column(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val up = BeatCount.of(beats).upPct(avail)
                Text("24 小时在线", c.text, 14, weight = FontWeight.Medium)
                Text("已离线 · 在线率 ${up?.let { "${f1(it)}%" } ?: HOST_DASH}", c.textSecondary, 12)
                StatusCells(cells, ticks = listOf(ChartTick(0f, fmt("HH:mm", now - ONE_DAY_MS)), ChartTick(1f, "现在", now = true)))
                StatusLegend(cells)
            }
        }
    }
}

private const val ONE_DAY_MS = 86_400_000L

/** 一台主机的走势缓冲: 时刻 (从旧到新) 与每个字段对应的读数 (null 是那一刻没报)。 */
data class HostBuffer(val ts: List<Long>, val fields: Map<String, List<Double?>>) {
    fun values(f: String): List<Double?> = fields[f] ?: List(ts.size) { null }
}

private data class Ref(val value: Double, val label: String, val color: Color)
private data class Series(val label: String, val field: String, val color: Color = Color.Unspecified)
private data class Scale(val div: Double, val fmt: (Double) -> String)
// num / unit: 走势卡的大数字与单位分开写 (36.4 + %); fmt 是带单位的整句 (多系列的摘要与纵轴)
private data class ChartDef(val id: String, val focus: AlertField?, val title: String, val icon: String, val series: List<Series>, val fmt: (Double) -> String, val top: (Double) -> Double, val refs: List<Ref>, val scaleOf: ((Double) -> Scale)? = null, val num: (Double) -> String = ::f1, val unit: String = "")

private fun pct(v: Double) = "${f1(v)}%"
private fun up10(v: Double) = max(TEN, ceil(v / TEN) * TEN)

@Composable
private fun chartsOf(cores: Int?, hasTemp: Boolean): List<ChartDef> {
    val c = Aioa.colors
    // 先 90 后 80: 第二条的标签写在线下面, 两条挨得近也不叠; 线本身不着色 (静), 过线由走势卡的 tone 给
    val usage = listOf(Ref(USAGE_HOT, "90%", c.danger), Ref(USAGE_WARN, "80%", c.warning))
    val load = cores?.let { listOf(Ref(it.toDouble(), "$it 核", c.warning)) }.orEmpty()
    val net: (Double) -> Scale = { p -> if (p >= KIB_D) Scale(KIB_D) { "${f1(it)}M/s" } else Scale(1.0) { "${f1(it)}K/s" } }
    val two: (Double) -> String = { String.format(Locale.US, "%.2f", it) }
    return listOfNotNull(
        ChartDef("cpu", AlertField.CPU, "CPU", "cpu", listOf(Series("CPU", "cpu")), ::pct, { PCT_TOP.toDouble() }, usage, unit = "%"),
        ChartDef("mem", AlertField.MEM, "内存", "memory-stick", listOf(Series("内存", "mem")), ::pct, { PCT_TOP.toDouble() }, usage, unit = "%"),
        ChartDef("disk", AlertField.DISK, "磁盘", "hard-drive", listOf(Series("磁盘", "disk")), ::pct, { PCT_TOP.toDouble() }, usage, unit = "%"),
        ChartDef("net", null, "网速", "arrow-left-right", listOf(Series("下行", "rx"), Series("上行", "tx")), { rateShort(it) }, ::niceTop, emptyList(), net),
        ChartDef("load", null, "负载", "gauge", listOf(Series("负载", "load")), two, { p -> niceTop(max(p, (cores ?: 0) * LOAD_HEAD)) }, load, num = two),
        if (hasTemp) ChartDef("temp", AlertField.TEMP, "温度", "thermometer", listOf(Series("温度", "temp")), { "${f1(it)}°C" }, { p -> up10(max(TEMP_FLOOR, p)) }, listOf(Ref(TEMP_HOT, "${TEMP_HOT.toInt()}°C", c.danger)), unit = "°C") else null,
    )
}

/** 读数过了哪条参考线: 过严重色那条是严重, 过别的是警告, 都没过不着色。 */
@Composable
private fun toneOf(def: ChartDef, now: Double?): DataTone {
    val hit = now?.let { v -> def.refs.filter { v >= it.value }.maxByOrNull { it.value } } ?: return DataTone.Neutral
    return if (hit.color == Aioa.colors.danger) DataTone.Critical else DataTone.Warn
}

/**
 * 走势 (切点 ui.res.hosts.trends): 1h / 6h / 24h 切同一份缓冲 (探针 watch 时推来的最近 1440 个一分钟点 + 之后的实时点, 不另取),
 * 六张图 CPU / 内存 / 磁盘 / 网速 (下行 + 上行) / 负载 / 温度 (没报温度就不画); 每格取峰值, 没数据的格断开不补;
 * 占比图画 80 / 90 参考线, 负载画核数线, 温度画 85°C 线; focus 是告警标点进来要看的那张 (描边并滚到它); 最后一行写探针没报的读数 (切点 ui.res.hosts.unreported)。
 */
@Composable
fun HostTrendBlock(buf: HostBuffer, cores: Int?, online: Boolean, lastTemp: Double?, range: TrendRange, onRange: (TrendRange) -> Unit, modifier: Modifier = Modifier, focus: AlertField? = null) {
    val c = Aioa.colors
    val hasTemp = buf.values("temp").any { it != null } || lastTemp != null
    val cpu = buf.values("cpu")
    val span = spanOf(buf.ts, cpu)
    val ready = trendOf(cpu) != null
    val short = ready && span < range.ms - 2 * MIN_MS
    val hint = when {
        !ready -> if (online) "探针推来最近 24 小时的一分钟点, 几秒后出图" else "探针离线, 没有走势"
        short -> "探针只给了最近 ${spanText(span)}, 更早的没有数据"
        else -> "最近 ${range.label} · 每格取峰值"
    }
    Point(HostPoints.TRENDS) {
        KitBlock("走势", modifier, icon = "activity") {
            Text(hint, c.textSecondary, 12, maxLines = 2)
            if (ready) {
                KitSegment(TrendRange.entries, range, { it.text }, onRange, fill = true)
                AdaptiveGrid(chartsOf(cores, hasTemp), minCell = CHART_MIN, gap = 12.dp) { d -> Chart(d, buf, range, focused = d.focus != null && d.focus == focus) }
            } else KitQuiet(if (online) "等探针推送, 几秒后出图" else "探针离线, 没有实时数据; 上线后打开这页, 探针会推来最近 24 小时", icon = "activity")
            Point(HostPoints.UNREPORTED) { Paragraph("探针没报: ${unreportedOf(hasTemp).joinToString(" · ")} (这里不拿别的数凑)", c.textSecondary, 12) }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class)
@Composable
private fun Chart(def: ChartDef, buf: HostBuffer, range: TrendRange, focused: Boolean) {
    val near = remember { BringIntoViewRequester() }
    LaunchedEffect(focused) { if (focused) near.bringIntoView() }
    val shape = RoundedCornerShape(AioaShape.control)
    Column(Modifier.fillMaxWidth().bringIntoViewRequester(near).focusRing(shape, focused).padding(4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (def.series.size == 1) StatChart(def, buf, range) else AreaChartOf(def, buf, range)
    }
}

/** 单系列 (切点 ui.res.hosts.trends 的一张): 库件走势卡, 布局跟设置 (默认 A), 线断开的格不画, 按住读那一格的时刻。 */
@Composable
private fun StatChart(def: ChartDef, buf: HostBuffer, range: TrendRange) {
    val c = Aioa.colors
    val s = def.series.first()
    val pts = sliceRange(buf.ts, buf.values(s.field), range.ms).filter { it.v != null }
    // 现在 = 缓冲里最后一个真实读数 (格里取的是峰值, 不当现在用)
    val now = buf.values(s.field).lastOrNull { it != null }
    if (pts.size < 2) {
        Text(def.title, c.text, 14, weight = FontWeight.Medium)
        Text("探针没报这一项", c.textSecondary, 12, Modifier.padding(vertical = 24.dp))
        return
    }
    val times = pts.map { fmt("HH:mm", it.t) }
    StatTrendCard(
        pts.map { it.v!!.toFloat() }, now?.let(def.num) ?: HOST_DASH,
        label = def.title, unit = def.unit, axis = listOf(times.first(), times[times.size / 2], "现在"), range = "近 ${range.label}",
        fmt = { def.num(it.toDouble()) }, at = { times.getOrElse(it) { "" } }, tone = toneOf(def, now),
    )
}

/** 多系列 (网速: 下行 + 上行): 库件面积走势, 灰阶由亮到暗区分系列, 图例同色。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AreaChartOf(def: ChartDef, buf: HostBuffer, range: TrendRange) {
    val c = Aioa.colors
    val st = stillInk()
    val raw = def.series.map { s -> s to sliceRange(buf.ts, buf.values(s.field), range.ms) }
    val rawPeak = raw.flatMap { (_, pts) -> pts.mapNotNull { it.v } }.maxOrNull() ?: 0.0
    val scale = def.scaleOf?.invoke(rawPeak) ?: Scale(1.0, def.fmt)
    val top = def.top(maxOf(rawPeak / scale.div, def.refs.maxOfOrNull { it.value } ?: 0.0))
    val labels = raw.firstOrNull()?.second?.map { fmt("HH:mm", it.t) }.orEmpty()
    val summary = raw.joinToString(" · ") { (s, _) -> "${s.label} ${buf.values(s.field).lastOrNull { it != null }?.let(def.fmt) ?: HOST_DASH}" }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(def.icon, c.textSecondary, 14.dp)
        Text(def.title, c.text, 14, weight = FontWeight.Medium)
        Text(summary, c.textSecondary, 12, Modifier.weight(1f).padding(start = 8.dp), maxLines = 1)
    }
    if (labels.size >= 2) AreaTrend(
        labels,
        raw.map { (s, pts) -> AreaSeries(s.label, pts.map { p -> p.v?.let { (it / scale.div).toFloat() } }, s.color) },
        top.toFloat(),
        refs = def.refs.map { ChartRef(it.value.toFloat(), it.label, it.color) },
        fmt = { scale.fmt(it.toDouble()) },
        height = CHART_H,
    ) else Text("探针没报这一项", c.textSecondary, 12, Modifier.padding(vertical = 24.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        def.series.forEachIndexed { i, s ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LegendLine(if (i == 0) st.trendOf(s.color) else st.part(i - 1, s.color))
                Text(s.label, c.textSecondary, 12)
            }
        }
    }
}

@Composable
private fun LegendLine(color: Color) = androidx.compose.foundation.Canvas(Modifier.width(LEGEND_W).height(2.dp)) { drawRect(color) }

/** 活动卡的 CPU 走势: 最近 1 小时的真实读数 (断开的格不画); 不够两个点时为 null, 调用方退回大数字。 */
fun hostCpuPoints(buf: HostBuffer) = sliceRange(buf.ts, buf.values("cpu"), TrendRange.H1.ms).filter { it.v != null }.takeIf { it.size >= 2 }

/** 活动卡顶上的 CPU (同 v4 展板主机详情): 走势卡 (布局跟设置, 默认 A), 大数字是现在, 说明写状态 · 核数 · 负载, 按住读那一分钟。 */
@Composable
fun HostCpuStat(buf: HostBuffer, cpu: Double?, note: String, tone: DataTone, modifier: Modifier = Modifier) {
    val pts = hostCpuPoints(buf) ?: return
    val times = pts.map { fmt("HH:mm", it.t) }
    StatTrendCard(
        pts.map { it.v!!.toFloat() }, cpu?.let(::f1) ?: HOST_DASH, modifier,
        label = "CPU", unit = "%", caption = note, axis = listOf("1 小时前", "30 分", "现在"), range = "近 1 小时",
        fmt = { f1(it.toDouble()) }, at = { times.getOrElse(it) { "" } }, tone = tone,
    )
}
