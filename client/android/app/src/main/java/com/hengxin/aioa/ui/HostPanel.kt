package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.LineChart
import com.hengxin.aioa.kit.Meter
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.UsageBar
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.proto.HostCard
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

internal const val FIELD_CPU = "cpu"
private const val FIELD_MEM = "mem"
internal const val FIELD_DISK = "disk"
internal const val FIELD_LOAD = "load"
private const val FIELD_RX = "rx"
private const val FIELD_TX = "tx"
private const val KIB = 1024.0
private const val UNITS = "KMGT"
private const val MINUTE_MS = 60_000L
private const val HOUR_MIN = 60L
private const val DAY_MIN = 1440L
internal const val PCT = 100.0
private const val OFFLINE_ALPHA = 0.55f
private const val CPU_LINE_ALERT = 90f
private const val DASH = "-"
// 分段条格数: 卡宽约 330 时每格 12dp 左右
private const val SEGMENTS = 24
internal const val UNIT_CORE = "核"
private val METER_H = 10.dp
private const val TXT_AUTO = "自动更新"
private const val TXT_AUTO_HINT = "服务端有新版探针时, 这台一上线就自动更新; 自检不过留旧版, 6 小时后再试。"

/**
 * 主机卡片: 名称与状态, 一行概况, CPU / 内存 / 磁盘 用 "已用 / 总量" 的分段条 (深色荧光), 网速等小事实, 心跳条, 操作。
 * 有人在看时用实时点, 否则用 10 分钟快照。
 */
@Composable
fun HostPanel(state: MetricsState, host: HostCard, onTerminal: (() -> Unit)? = null, onUpdate: (() -> Unit)? = null, onDelete: (() -> Unit)? = null, onAuto: ((Boolean) -> Unit)? = null) {
    val c = Aioa.colors
    val pal = chartPalette()
    val live = if (host.online) state.samples[host.subject]?.lastOrNull() else null
    val v = host.last?.values.orEmpty() + live?.values.orEmpty()
    Card(Modifier.alpha(if (host.online) 1f else OFFLINE_ALPHA)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Dot(if (host.online) c.success else c.textSecondary)
            Text(host.subject, c.text, 17, Modifier.weight(1f), FontWeight.SemiBold)
            Text(status(host, live != null), c.textSecondary, 12)
        }
        val meta = listOfNotNull(host.ip, host.os, host.arch, host.pv?.let { "探针 v$it" } ?: "探针旧版").joinToString(" · ")
        if (meta.isNotEmpty()) Text(meta, c.textSecondary, 12)
        Column(Modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            HostUsage("CPU", v[FIELD_CPU], host.cores?.toDouble(), UNIT_CORE, pal.primary)
            HostUsage("内存", v[FIELD_MEM], host.memTotal, null, pal.amber)
            HostUsage("磁盘", v[FIELD_DISK], host.diskTotal, null, pal.teal)
        }
        KitFacts(
            listOfNotNull(
                KitFact("网速", "↓${rate(v[FIELD_RX])} ↑${rate(v[FIELD_TX])}"),
                KitFact("负载", v[FIELD_LOAD]?.let(::one) ?: DASH),
                KitFact("在线率 24h", host.avail?.let { "${one(it)}%" } ?: DASH),
                host.bootAt?.takeIf { host.online }?.let { KitFact("已运行", uptime(it)) },
            ),
            Modifier.padding(top = 4.dp),
        )
        beatsNow(host)?.let { HeartbeatBar(it) }
        // 自动更新: 认远程更新的探针才能开 (离线也能设, 上线时生效); 卡里不再套一层行内边距, 字与上面同一条竖线
        if (onAuto != null && host.pv != null) {
            Row(Modifier.fillMaxWidth().pointerTap { onAuto(!host.auto) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(TXT_AUTO, c.text, 15)
                    Paragraph(TXT_AUTO_HINT, c.textSecondary, 12)
                }
                FlatSwitch(host.auto, onChange = onAuto)
            }
        }
        // 管理 (#184): 终端与更新只在在线且条件满足时给; 删除随时可用, 放最右
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (onTerminal != null && host.online && host.shell) HxButton("终端", onTerminal, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "terminal")
            if (onUpdate != null && host.online && host.pv != null) HxButton("更新探针", onUpdate, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "refresh-cw")
            Spacer(Modifier.weight(1f))
            if (onDelete != null) HxButton("删除", onDelete, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm, icon = "trash-2")
        }
    }
    val cpu = state.series(host.subject, FIELD_CPU)
    if (host.online && cpu.size > 1) {
        Card {
            CardHeader(Constants.ICON_ACTIVITY, "${host.subject} CPU 走势", SOURCE_PROBE)
            LineChart(cpu.map { (ts, value) -> Point(clock(ts), value) }, PERCENT, threshold = CPU_LINE_ALERT)
        }
    }
}

/** 一项用量: 有总量时是 "已用 / 总量 单位" (unit 为空表示字节, 按总量挑 MB / GB / TB), 没有总量才只给百分比。 */
@Composable
internal fun HostUsage(label: String, pct: Double?, total: Double?, unit: String?, color: Color, segments: Int = SEGMENTS) {
    val c = Aioa.colors
    if (total != null && total > 0 && pct != null) {
        val (div, u) = if (unit != null) 1.0 to unit else byteScale(total)
        UsageBar(label, (total * pct / PCT / div).toFloat(), (total / div).toFloat(), u, color, segments = segments)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Text(label, c.textSecondary, 12, Modifier.weight(1f))
            Text(pct?.let { "${one(it)}%" } ?: DASH, c.text, 13, weight = FontWeight.Medium)
        }
        Meter(((pct ?: 0.0) / PCT).toFloat(), color, Modifier.fillMaxWidth().height(METER_H), segments)
    }
}

/** 字节总量对应的显示单位: 除数与单位名 (总量够 1024 才进一级)。 */
internal fun byteScale(total: Double): Pair<Double, String> {
    var div = 1.0
    var unit = "B"
    for (u in UNITS) {
        if (total / div < KIB) break
        div *= KIB
        unit = "${u}B"
    }
    return div to unit
}

private fun status(h: HostCard, live: Boolean): String = when {
    !h.online -> "离线 · ${stamp(h.seen)}"
    live -> "实时"
    else -> "快照 ${stamp(h.seen)}"
}

private fun stamp(ms: Long) = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA).format(Date(ms))

internal fun one(v: Double) = if (v >= PCT) v.roundToInt().toString() else "%.1f".format(Locale.US, v)

/** 字节数换成可读大小。 */
internal fun size(bytes: Double): String {
    var v = bytes
    var unit = "B"
    for (u in UNITS) {
        if (v < KIB) break
        v /= KIB
        unit = "${u}B"
    }
    return "${one(v)} $unit"
}

private fun rate(kbps: Double?): String = kbps?.let { size(it * KIB) + "/s" } ?: DASH

internal fun uptime(bootAt: Long): String {
    val min = (System.currentTimeMillis() - bootAt) / MINUTE_MS
    return when {
        min >= DAY_MIN -> "${min / DAY_MIN} 天 ${min % DAY_MIN / HOUR_MIN} 小时"
        min >= HOUR_MIN -> "${min / HOUR_MIN} 小时 ${min % HOUR_MIN} 分"
        else -> "$min 分"
    }
}
