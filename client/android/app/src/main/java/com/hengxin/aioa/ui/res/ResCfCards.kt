package com.hengxin.aioa.ui.res

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.settings.rememberCached
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.ChartTick
import com.hengxin.hxui.DataCard
import com.hengxin.hxui.FocusBars
import com.hengxin.hxui.TrendChart
import com.hengxin.hxui.chartPalette
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

// 与 CF 额度页的 "按时段" 同一个接口与缓存名, 两边共用一份
private const val PATH = ApiPaths.PATH_CF_USAGE
private const val CACHE = "cf-tl-1h"
private const val BUCKET = "1h"
private const val WARN = 80f
private const val BARS = 8
private const val KILO = 1000f

/** 一项额度的时段数据: 每段增量, 累计, 预计 (未来段才有), 额度。 */
private class CfLine(val label: String, val unit: String, val limit: Float, val points: List<Float>, val cum: List<Float>, val proj: List<Float?>, val ratio: Float?)

private class CfDay(val start: Long, val bucketMs: Long, val count: Int, val resetAt: Long, val lines: List<CfLine>)

private fun JSONArray?.floats(): List<Float> = this?.let { a -> (0 until a.length()).map { a.optDouble(it, 0.0).toFloat() } }.orEmpty()
private fun JSONArray?.maybe(): List<Float?> = this?.let { a -> (0 until a.length()).map { if (a.isNull(it)) null else a.optDouble(it).toFloat() } }.orEmpty()

private fun parse(b: JSONObject?): CfDay? {
    if (b == null || !b.optBoolean("configured")) return null
    val t = b.optJSONObject("timeline") ?: return null
    val arr = t.optJSONArray("series") ?: return null
    val lines = (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.mapNotNull { o ->
        val limit = o.optDouble("limit", 0.0).toFloat()
        // 存量类 (level) 与没有额度, 拿不到数据的不画走势
        if (o.optString("kind") == "level" || limit <= 0f || o.has("unavailable") && o.optString("unavailable").isNotEmpty()) return@mapNotNull null
        val ratio = o.optJSONObject("projection")?.takeIf { it.has("ratio") && !it.isNull("ratio") }?.optDouble("ratio")?.toFloat()
        CfLine(o.optString("label"), o.optString("unit"), limit, o.optJSONArray("points").floats(), o.optJSONArray("cumulative").floats(), o.optJSONArray("projected").maybe(), ratio)
    }
    return CfDay(t.optLong("start"), t.optLong("bucketMs"), t.optInt("count"), t.optLong("resetAt"), lines)
}

private fun hh(ms: Long) = SimpleDateFormat("HH", Locale.CHINA).format(Date(ms))
private fun hm(ms: Long) = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))

private fun short(v: Float): String = if (v >= KILO) "%.1fk".format(Locale.US, v / KILO) else v.roundToInt().toString()

/**
 * 资源站存储分区的 CF 额度 (主人): 今天用得最多的一项画成数据卡, 一张是累计走势 (现在线 + 预计虚线 + 额度空心环),
 * 一张是最近几小时的增量 (只亮当前小时)。没配置或不是主人时什么都不画。
 */
@Composable
internal fun CfCards(open: () -> Unit) {
    val day = parse(rememberCached(CACHE, PATH, mapOf("bucket" to BUCKET)).body) ?: return
    val top = day.lines.filter { it.cum.isNotEmpty() }.maxByOrNull { it.cum.last() / it.limit } ?: return
    val c = Aioa.colors
    val pal = chartPalette()
    val cur = top.cum.lastIndex
    val pct = top.cum.map { it / top.limit * PCT.toFloat() }
    val plan = top.proj.drop(cur + 1).map { (it ?: top.cum.last()) / top.limit * PCT.toFloat() }
    val now = if (day.count > 1) cur.toFloat() / (day.count - 1) else 1f
    val end = ((top.ratio ?: 0f) * PCT.toFloat()).roundToInt()
    val hot = pct.last() >= WARN || end >= WARN
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        DataCard(
            "gauge", "CF 额度", pct.last().roundToInt().toString(), unit = "%", meta = "今天 · %",
            delta = top.ratio?.let { "预计 $end%" }, deltaTone = if (hot) c.warning else c.textSecondary,
            caption = "${top.label} · ${hm(day.resetAt)} 重置", accent = pal.amber, onClick = open,
        ) {
            TrendChart(
                pct, it, now = now, plan = plan, target = PCT.toFloat(), lo = 0f, hi = maxOf(PCT.toFloat(), plan.maxOrNull() ?: 0f),
                ticks = listOf(ChartTick(0f, hh(day.start)), ChartTick(now, "现在", now = true), ChartTick(1f, hh(day.resetAt))).distinctBy { t -> t.at },
            )
        }
        val bars = top.points.takeLast(BARS)
        if (bars.size >= 2) {
            val first = top.points.size - bars.size
            val last = bars.last()
            val prev = bars[bars.lastIndex - 1]
            val delta = if (prev > 0f) ((last - prev) / prev * PCT.toFloat()).roundToInt() else null
            DataCard(
                "activity", top.label, short(last), unit = top.unit, meta = "每小时",
                delta = delta?.let { if (it >= 0) "↑ $it%" else "↓ ${-it}%" }, deltaTone = c.textSecondary,
                caption = "这一小时 · 上一小时 ${short(prev)}", accent = pal.teal, onClick = open,
            ) {
                FocusBars(bars, it, labels = bars.indices.map { i -> if (i % 2 == bars.lastIndex % 2) hh(day.start + (first + i) * day.bucketMs) else "" }, fmt = ::short)
            }
        }
    }
}
