package com.hengxin.aioa.ui.res

import androidx.compose.runtime.Composable
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ChartBand
import com.hengxin.aioa.kit.ChartTick
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.FocusBars
import com.hengxin.aioa.kit.TrendChart
import com.hengxin.aioa.kit.chartPalette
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
private const val BEAT_OK = 'g'
private const val BEAT_NONE = 'n'
// 心跳每格 24 分钟, 10 格并成一根 4 小时的柱
private const val BEATS_PER_BAR = 10
private const val HOURS_PER_BAR = 4
private const val HOUR_MS = 3_600_000L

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
 * 主机详情的数据卡 (refs/grok-cards.png): CPU 阶梯线 + avg 虚线 + 空闲色块, 内存走势, 24 小时在线 (心跳并成 4 小时一柱, 只亮当前柱, 99% 目标线)。
 * 走势只用页面可见时探针推来的点, 不够 3 个点就不画。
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
        DataCard(
            "cpu", "CPU", one(v.last().toDouble()), unit = "%", meta = "最近 · %",
            delta = vsAvg(v.last(), avg), deltaTone = if (v.last() > avg) c.warning else c.success,
            caption = "均值 ${one(avg.toDouble())} · 峰值 ${one(v.max().toDouble())}", accent = pal.teal,
        ) { TrendChart(v, it, avg = avg, band = idleBand(v, avg), step = true, lo = 0f, ticks = ticks) }
    }
    val mem = state.series(h.subject, FIELD_MEM)
    if (h.online && mem.size >= MIN_POINTS) {
        val v = mem.map { it.second }
        DataCard(
            "memory-stick", "内存", one(v.last().toDouble()), unit = "%", meta = "最近 · %",
            caption = "区间 ${one(v.min().toDouble())} - ${one(v.max().toDouble())}", accent = pal.amber,
        ) { TrendChart(v, it, lo = 0f, hi = PCT.toFloat(), ticks = listOf(ChartTick(0f, hm(mem.first().first)), ChartTick(1f, "现在", now = true))) }
    }
    val beats = beatsNow(h) ?: return
    val bars = beats.chunked(BEATS_PER_BAR).map { s ->
        val known = s.count { it != BEAT_NONE }
        if (known == 0) 0f else s.count { it == BEAT_OK } * PCT.toFloat() / known
    }
    if (bars.isEmpty()) return
    val now = System.currentTimeMillis()
    val labels = bars.indices.map { i -> if (i % 2 == bars.lastIndex % 2) hm(now - (bars.lastIndex - i) * HOURS_PER_BAR * HOUR_MS).take(2) else "" }
    DataCard(
        "activity", "在线", h.avail?.let { one(it) } ?: one(bars.last().toDouble()), unit = "%", meta = "24 小时 · %",
        caption = if (h.online) "现在在线 · 每柱 $HOURS_PER_BAR 小时" else "已离线", accent = pal.green,
    ) { FocusBars(bars, it, labels = labels, target = TARGET, lo = 0f, hi = PCT.toFloat()) }
}

private const val TARGET = 99f
