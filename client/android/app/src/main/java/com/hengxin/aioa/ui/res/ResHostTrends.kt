package com.hengxin.aioa.ui.res

import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CellStatus
import com.hengxin.aioa.kit.ChartBand
import com.hengxin.aioa.kit.ChartTick
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.StatusCells
import com.hengxin.aioa.kit.StatusLegend
import com.hengxin.aioa.kit.TrendChart
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.kit.dataToneOf
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.ui.FIELD_CPU
import com.hengxin.aioa.ui.MetricsState
import com.hengxin.aioa.ui.beatsNow
import com.hengxin.aioa.ui.one
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

private const val FIELD_MEM = "mem"
private const val MIN_POINTS = 3
// 低于均值这个比例且连续这么多点, 算一段 "空闲" 色块
private const val IDLE_RATIO = 0.6f
private const val IDLE_RUN = 3
// 心跳串的字: 正常 / 延迟大 / 失联 / 没有数据 (同 Heartbeat.kt)
private val BEAT_STATUS = mapOf('g' to CellStatus.Up, 'y' to CellStatus.Degraded, 'r' to CellStatus.Down)
private const val DAY_MS = 86_400_000L
// 读数的语义阈值: CPU / 内存到这里算留意 / 严重, 在线率低于这里算留意 / 严重
private const val CPU_WARN = 70f
private const val CPU_CRIT = 90f
private const val MEM_WARN = 80f
private const val MEM_CRIT = 92f
private const val UP_WARN = 99f
private const val UP_CRIT = 95f
private const val UNIT_PCT = "%"

private fun hm(ms: Long) = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))

/** 最长一段明显低于均值的区间 (横向比例), 不够长就没有。 */
private fun idleBand(v: List<Float>, avg: Float): ChartBand? {
    var best = 0 to 0
    var start = -1
    v.forEachIndexed { i, x ->
        if (x < avg * IDLE_RATIO) { if (start < 0) start = i } else start = -1
        if (start >= 0 && i - start + 1 > best.second - best.first) best = start to i + 1
    }
    if (best.second - best.first < IDLE_RUN || v.size < 2) return null
    val last = (v.size - 1).toFloat()
    return ChartBand(best.first / last, (best.second - 1) / last, "空闲")
}

/** 相对均值的变化胶囊: "↑ 57%"; 均值为 0 时不给。 */
private fun vsAvg(cur: Float, avg: Float): String? {
    if (avg <= 0f) return null
    val d = ((cur - avg) / avg * PCT.toFloat()).roundToInt()
    return if (d >= 0) "↑ $d%" else "↓ ${-d}%"
}

/**
 * 主机详情的数据卡 (refs/grok-cards.png): CPU 阶梯线 + 均值虚线 + 空闲色块, 内存走势, 24 小时在线 (每 24 分钟一格的状态格, 按正常 / 延迟 / 失联 / 无数据上色)。
 * 读数按阈值上语义色; 变化胶囊只在读数本身到了留意线才用警示色。走势只用页面可见时探针推来的点, 不够 3 个点就不画。
 */
@Composable
internal fun HostTrends(state: MetricsState, h: HostCard) {
    val c = Aioa.colors
    val pal = chartPalette()
    val cpu = state.series(h.subject, FIELD_CPU)
    if (h.online && cpu.size >= MIN_POINTS) {
        val v = cpu.map { it.second }
        val avg = v.average().toFloat()
        val ticks = listOf(ChartTick(0f, hm(cpu.first().first)), ChartTick(1f, "现在", now = true))
        val tone = dataToneOf(v.last(), CPU_WARN, CPU_CRIT)
        DataCard(
            "cpu", "CPU", one(v.last().toDouble()), unit = UNIT_PCT, meta = "最近",
            delta = vsAvg(v.last(), avg), deltaTone = if (tone == DataTone.Ok) c.textSecondary else c.warning, tone = tone,
            caption = "均值 ${one(avg.toDouble())} · 峰值 ${one(v.max().toDouble())}", accent = pal.teal,
        ) { TrendChart(v, it, avg = avg, band = idleBand(v, avg), step = true, lo = 0f, ticks = ticks, unit = UNIT_PCT) }
    }
    val mem = state.series(h.subject, FIELD_MEM)
    if (h.online && mem.size >= MIN_POINTS) {
        val v = mem.map { it.second }
        DataCard(
            "memory-stick", "内存", one(v.last().toDouble()), unit = UNIT_PCT, meta = "最近", tone = dataToneOf(v.last(), MEM_WARN, MEM_CRIT),
            caption = "区间 ${one(v.min().toDouble())} - ${one(v.max().toDouble())}", accent = pal.amber,
        ) { TrendChart(v, it, lo = 0f, hi = PCT.toFloat(), unit = UNIT_PCT, ticks = listOf(ChartTick(0f, hm(mem.first().first)), ChartTick(1f, "现在", now = true))) }
    }
    val beats = beatsNow(h) ?: return
    val cells = beats.map { BEAT_STATUS[it] ?: CellStatus.NoData }
    if (cells.isEmpty()) return
    val known = cells.filter { it != CellStatus.NoData }
    val up = h.avail?.toFloat() ?: if (known.isEmpty()) null else known.count { it == CellStatus.Up } * PCT.toFloat() / known.size
    val now = System.currentTimeMillis()
    DataCard(
        "activity", "在线", up?.let { one(it.toDouble()) } ?: "-", unit = if (up != null) UNIT_PCT else "", meta = "24 小时",
        tone = up?.let { dataToneOf(it, UP_WARN, UP_CRIT, lowerIsWorse = true) } ?: DataTone.Neutral,
        caption = if (h.online) "现在在线 · 每格 24 分钟" else "已离线", accent = pal.green, chartBelow = true,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            StatusCells(cells, ticks = listOf(ChartTick(0f, hm(now - DAY_MS)), ChartTick(1f, "现在", now = true)))
            StatusLegend(cells)
        }
    }
}
