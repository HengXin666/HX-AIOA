package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.BigReadout
import com.hengxin.aioa.kit.ChartTick
import com.hengxin.aioa.kit.RankBars
import com.hengxin.aioa.kit.RankItem
import com.hengxin.aioa.kit.Readout
import com.hengxin.aioa.kit.Readouts
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.TrendChart
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.CountUp
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette
import com.hengxin.aioa.link.BatteryLog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// 调试模式的可视化 (#139): 请求状态分布, 耗时, 最常 / 最慢的路径, 近 24 小时电量曲线; 文字记录仍在下面

private const val TOP = 5
private const val P95 = 0.95
private const val BATTERY_SLOTS = 48
private val BATTERY_H = 88.dp
private val CLOCK = java.text.SimpleDateFormat("HH:mm", java.util.Locale.CHINA)

/** 一行请求记录: "HH:mm:ss GET /api/v1/x 200 123ms"; 路径里可能有空格 (外部地址的说明), 从两头取。 */
data class HttpLine(val method: String, val path: String, val code: String, val ms: Long)

fun parseHttp(line: String): HttpLine? {
    val p = line.trim().split(' ')
    if (p.size < 5) return null
    val ms = p.last().removeSuffix("ms").toLongOrNull() ?: return null
    return HttpLine(p[1], p.subList(2, p.size - 2).joinToString(" "), p[p.size - 2], ms)
}

/** 状态分档: 2xx / 3xx / 4xx / 5xx / 失败 (异常名)。 */
fun codeClass(code: String): Int = code.toIntOrNull()?.let { (it / 100).coerceIn(1, 5) } ?: 0

@Composable
fun HttpVisual(lines: List<String>) {
    val rows = lines.mapNotNull(::parseHttp)
    if (rows.isEmpty()) return
    val c = Aioa.colors
    val pal = hxPalette()
    val sorted = rows.map { it.ms }.sorted()
    val p95 = sorted[((sorted.size - 1) * P95).toInt()]
    val fail = rows.count { codeClass(it.code) == 0 || codeClass(it.code) >= 4 }
    val classes = listOf(2 to ("2xx" to c.success), 3 to ("3xx/101" to pal.chart1), 4 to ("4xx" to c.warning), 5 to ("5xx" to c.danger), 0 to ("断开" to c.textSecondary))
    val counts = classes.map { (k, v) -> Triple(v.first, v.second, rows.count { codeClass(it.code) == k || (k == 3 && codeClass(it.code) == 1) }) }.filter { it.third > 0 }
    // 活动卡读法: 大读数 (请求数) + 等宽读数 (中位 / P95), 状态分布是分段刻度条, 最常 / 最慢是排行条
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        BigReadout("请求", "${rows.size}", unit = "次", note = if (fail > 0) "$fail 次失败" else "没有失败")
        Readouts(listOf(Readout("中位", "${sorted[sorted.size / 2]} ms"), Readout("P95", "$p95 ms"), Readout("失败", "$fail")))
        val parts = counts.map { (label, color, n) -> TickPart(n.toFloat() / rows.size, color, label) }
        TickMeter(parts, height = 14.dp)
        TickLegend(parts)
        val byPath = rows.groupBy { it.path }
        Bars("最常请求", byPath.mapValues { it.value.size.toLong() }, "次", pal.chart1)
        Bars("最慢 (平均)", byPath.mapValues { e -> e.value.sumOf { it.ms } / e.value.size }, "ms", pal.chart2)
    }
}

@Composable
private fun Kpi(n: Int, label: String, tone: Color, modifier: Modifier) {
    // 琉璃内嵌小卡 (Kit Card 在 LocalLiuli 下), 语义色只留在数字上
    Card(modifier) {
        CountUp(n, 17, tone)
        Text(label, Aioa.colors.textSecondary, 11)
    }
}

/** 横条排行: 前 5 个, 条长按最大值。 */
@Composable
private fun Bars(title: String, data: Map<String, Long>, unit: String, color: Color) {
    val c = Aioa.colors
    val top = data.entries.sortedByDescending { it.value }.take(TOP)
    val max = (top.firstOrNull()?.value ?: 1L).coerceAtLeast(1L)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, c.textSecondary, 12)
        RankBars(top.map { (path, v) -> RankItem(path, "$v $unit", v.toFloat() / max) }, color)
    }
}

/** 近 24 小时电量曲线: 亮屏段底下铺浅色, 充电段用另一种颜色描线。 */
@Composable
fun BatteryVisual(tick: Int) {
    val context = LocalContext.current
    val pts = produceState(emptyList<BatteryLog.Point>(), tick) { value = withContext(Dispatchers.IO) { BatteryLog.points(context) } }.value
    if (pts.size < 2) return
    val c = Aioa.colors
    val pal = hxPalette()
    val t0 = pts.first().at
    val span = (pts.last().at - t0).coerceAtLeast(1L).toFloat()
    val last = pts.last()
    // 不等距的采样按时间重采样成等距的几十格 (每格取它之前最后一次读数), 交给 TrendChart; 充电时用成功色
    val values = List(BATTERY_SLOTS) { i ->
        val at = t0 + span * i / (BATTERY_SLOTS - 1)
        (pts.lastOrNull { it.at <= at } ?: pts.first()).pct.toFloat()
    }
    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        BigReadout("整机电量", "${last.pct}", unit = "%", note = if (last.plugged) "充电中" else if (last.screen) "亮屏中" else "")
        TrendChart(
            values, if (last.plugged) c.success else pal.chart2, lo = 0f, hi = 100f, height = BATTERY_H,
            ticks = listOf(ChartTick(0f, CLOCK.format(java.util.Date(t0))), ChartTick(1f, "现在", now = true)),
        )
    }
}

@Composable
private fun Legend(color: Color, label: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.width(10.dp).height(4.dp).clip(CircleShape).background(color))
        Text(label, Aioa.colors.textSecondary, 12)
    }
}
