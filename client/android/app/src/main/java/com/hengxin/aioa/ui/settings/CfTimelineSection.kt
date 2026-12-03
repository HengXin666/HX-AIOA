package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.ChartTick
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.TrendChart
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AdaptiveGrid
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.ComboKind
import com.hengxin.aioa.kit.ComboSeries
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.chartPalette
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// CF 额度按时段 (#215): 每个产品一组, 点开看每项的 柱 (每段增量) + 线 (累计, 预计) + 额度线; 与 Web CfTimelinePanel 同名同义。
private const val PATH = "api/v1/cf/usage"
private const val BUCKET_HOUR = "1h"
private const val BUCKET_HALF = "30m"
private const val PCT = 100.0
private const val WARN = 0.8
private const val BYTES = "B"
private const val TICKS = 4
private const val KILO = 1e3
private const val MEGA = 1e6
// "现在" 刻度离两端太近时不画, 免得与起止时刻叠在一起
private const val NOW_TICK_MIN = 0.15f
private const val NOW_TICK_MAX = 0.85f
private val PRODUCTS = listOf("do" to "Durable Objects", "d1" to "D1", "worker" to "Workers")

private class CfTlSeries(
    val product: String, val label: String, val unit: String, val level: Boolean, val limit: Double?, val total: Double,
    val points: List<Float>, val cumulative: List<Float>, val projected: List<Float?>,
    val ratio: Double?, val endOfDay: Double?, val overAt: Long?, val over: Boolean, val unavailable: String?,
)

private class CfTimelineData(val start: Long, val bucketMs: Long, val count: Int, val resetAt: Long, val at: Long, val series: List<CfTlSeries>)

private fun JSONArray?.floats(): List<Float> = this?.let { a -> (0 until a.length()).map { a.optDouble(it, 0.0).toFloat() } }.orEmpty()
private fun JSONArray?.nullableFloats(): List<Float?> = this?.let { a -> (0 until a.length()).map { if (a.isNull(it)) null else a.optDouble(it).toFloat() } }.orEmpty()
private fun JSONObject.optNum(k: String): Double? = if (has(k) && !isNull(k)) optDouble(k) else null

private fun series(o: JSONObject): CfTlSeries {
    val p = o.optJSONObject("projection")
    return CfTlSeries(
        o.optString("product"), o.optString("label"), o.optString("unit"), o.optString("kind") == "level", o.optNum("limit"), o.optDouble("total", 0.0),
        o.optJSONArray("points").floats(), o.optJSONArray("cumulative").floats(), o.optJSONArray("projected").nullableFloats(),
        p?.optNum("ratio"), p?.optNum("endOfDay"), p?.optNum("overAt")?.toLong(), p?.optBoolean("over") == true, o.optString("unavailable").ifEmpty { null },
    )
}

private fun timeline(o: JSONObject?): CfTimelineData? = o?.let { t ->
    val arr = t.optJSONArray("series")
    CfTimelineData(t.optLong("start"), t.optLong("bucketMs"), t.optInt("count"), t.optLong("resetAt"), t.optLong("at"), (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optJSONObject(it) }.map(::series))
}

private fun hm(ms: Long) = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))

private fun amount(v: Double, unit: String): String = when {
    unit == BYTES -> bytes(v.toLong())
    v % 1.0 == 0.0 -> String.format(Locale.US, "%,.0f %s", v, unit)
    else -> String.format(Locale.US, "%,.1f %s", v, unit)
}

private fun pct(v: Double, limit: Double?) = if (limit != null && limit > 0) String.format(Locale.US, "%.1f%%", v / limit * PCT) else ""

/** 一句话的推算, 与 Web projectionText 同义; second: 是否标红。 */
private fun projectionText(s: CfTlSeries): Pair<String, Boolean> {
    s.unavailable?.let { return it to false }
    if (s.level) return "当前 ${amount(s.total, s.unit)}${s.limit?.let { " / ${amount(it, s.unit)} (${pct(s.total, it)})" } ?: ""}" to (s.limit != null && s.total / s.limit >= WARN)
    return when {
        s.over && s.overAt != null -> "已在 ${hm(s.overAt)} 超额" to true
        s.overAt != null -> "按当前速度, 预计 ${hm(s.overAt)} 超额" to true
        s.ratio != null -> "按当前速度, 预计全天 ${Math.round(s.ratio * PCT)}%" to (s.ratio >= WARN)
        s.endOfDay != null -> "按当前速度, 预计全天 ${amount(s.endOfDay, s.unit)}" to false
        else -> amount(s.total, s.unit) to false
    }
}

private fun summaryOf(list: List<CfTlSeries>): String {
    val top = list.filter { it.unavailable == null && it.limit != null }
        .maxByOrNull { if (it.level) it.total / it.limit!! else it.ratio ?: 0.0 }
    return top?.let { "${it.label}: ${projectionText(it).first}" } ?: list.firstNotNullOfOrNull { it.unavailable }.orEmpty()
}

/** CF 额度页里的 "按时段": 1 小时 / 30 分钟切换, 每个产品一组, 手机一列, 平板两列。 */
@Composable
fun CfTimelineSection() {
    var bucket by rememberSaveable { mutableStateOf(BUCKET_HOUR) }
    // 每种桶各存一份: 切换时直接显示上次的
    val data = rememberCached("cf-tl-$bucket", PATH, mapOf("bucket" to bucket))
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Chip("1 小时", bucket == BUCKET_HOUR) { bucket = BUCKET_HOUR }
        Chip("30 分钟", bucket == BUCKET_HALF) { bucket = BUCKET_HALF }
    }
    val b = data.body
    val tl = timeline(b?.optJSONObject("timeline"))
    when {
        b == null && data.error.isNotEmpty() -> SettingsGroup { NoteRow(data.error, c.danger) }
        b == null -> SettingsGroup { NoteRow("加载中...") }
        tl == null -> SettingsGroup { NoteRow(b.optString("timelineError").ifEmpty { "服务端还没有时段数据" }, c.textSecondary) }
        else -> {
            val foot = "统计日按 UTC, 下次重置 ${hm(tl.resetAt)} (本地时间) · 数据 ${hm(tl.at)} · 服务端缓存 5 分钟"
            PRODUCTS.forEachIndexed { i, (key, label) ->
                val list = tl.series.filter { it.product == key }
                if (list.isNotEmpty()) ProductGroup(label, list, tl, open0 = key == PRODUCTS.first().first, footer = if (i == PRODUCTS.lastIndex) foot else null)
            }
        }
    }
}

@Composable
private fun ProductGroup(label: String, list: List<CfTlSeries>, tl: CfTimelineData, open0: Boolean, footer: String?) {
    val c = Aioa.colors
    var open by rememberSaveable(label) { mutableStateOf(open0) }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SettingsGroup(label, footer = footer) {
            Row(Modifier.fillMaxWidth().clickable { open = !open }.padding(16.dp)) {
                Text(summaryOf(list), c.textSecondary, 13, Modifier.weight(1f))
                Text(if (open) "收起" else "展开", c.accent, 13)
            }
        }
        // 每项一张数据卡 (布局 v2): 大数字是累计, 现在线左边是已用, 右边虚线是按当前速度的预计, 右端空心环是额度
        if (open) AdaptiveGrid(list, minCell = 320.dp, maxCols = 2) { SeriesCard(it, tl) }
    }
}

/** 数字缩写: 1.2k / 3.4M; 字节走 bytes()。 */
private fun compact(v: Double): String = when {
    v >= MEGA -> String.format(Locale.US, "%.1fM", v / MEGA).replace(".0M", "M")
    v >= KILO -> String.format(Locale.US, "%.1fk", v / KILO).replace(".0k", "k")
    v % 1.0 == 0.0 -> String.format(Locale.US, "%.0f", v)
    else -> String.format(Locale.US, "%.1f", v)
}

/** 大数字与单位分开: "1.2 GB" -> ("1.2", "GB")。 */
private fun bigOf(v: Double, unit: String): Pair<String, String> =
    if (unit == BYTES) bytes(v.toLong()).split(' ').let { it[0] to it.getOrElse(1) { "" } } else compact(v) to unit

@Composable
private fun SeriesCard(s: CfTlSeries, tl: CfTimelineData) {
    val c = Aioa.colors
    val pal = chartPalette()
    val (text, danger) = projectionText(s)
    val (value, unit) = bigOf(s.total, s.unit)
    val ratio = s.limit?.takeIf { it > 0 }?.let { s.total / it }
    val fmt = { v: Float -> if (s.unit == BYTES) bytes(v.toLong()) else compact(v.toDouble()) }
    DataCard(
        "activity", s.label, if (s.unavailable != null) "-" else value, unit = unit, meta = if (s.level) "存量" else "今天累计",
        delta = ratio?.let { pct(s.total, s.limit) }, deltaTone = if (ratio != null && ratio >= WARN) c.danger else c.textSecondary,
        caption = text, accent = if (danger) pal.amber else pal.teal,
    ) { accent ->
        if (s.unavailable != null) return@DataCard
        val cur = (s.points.size - 1).coerceAtLeast(0)
        val now = if (tl.count > 1) cur.toFloat() / (tl.count - 1) else 1f
        val past = if (s.level) s.points else s.cumulative.take(cur + 1)
        val plan = if (s.level) emptyList() else s.projected.drop(cur + 1).filterNotNull()
        val ticks = listOfNotNull(
            ChartTick(0f, hm(tl.start)),
            ChartTick(now, "现在", now = true).takeIf { now in NOW_TICK_MIN..NOW_TICK_MAX },
            ChartTick(1f, hm(tl.start + tl.count * tl.bucketMs)),
        )
        TrendChart(past, accent, now = now, plan = plan, target = s.limit?.toFloat(), lo = 0f, ticks = ticks, fmt = fmt)
    }
}
