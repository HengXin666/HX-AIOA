package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.proto.Quant
import com.hengxin.aioa.proto.QuantLine
import com.hengxin.hxui.KitLoading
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
import com.hengxin.hxui.AdaptiveGrid
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.ChartTick
import com.hengxin.hxui.DataCard
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.TrendChart
import com.hengxin.hxui.Text
import com.hengxin.hxui.chartPalette
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// CF 额度按时段 (#215, 布局 v2 数据卡): 每个产品一行摘要, 点开每项一张数据卡 (累计到现在 + 预计虚线 + 额度空心环); 与 Web CfTimelinePanel 同名同义。
private const val PATH = ApiPaths.PATH_CF_USAGE
private const val BUCKET_HOUR = "1h"
private const val BUCKET_HALF = "30m"
private const val PCT = 100.0
private const val WARN = 0.8
private const val BYTES = "B"
private const val TICKS = 4
private val PRODUCTS = listOf("do" to "Durable Objects", "d1" to "D1", "worker" to "Workers")

private class CfTlSeries(
    val product: String, val label: String, val unit: String, val level: Boolean, val limit: Double?, val total: Double,
    val points: List<Float>, val cumulative: List<Float>, val projected: List<Float?>,
    val ratio: Double?, val endOfDay: Double?, val overAt: Long?, val over: Boolean, val unavailable: String?,
    val quant: List<QuantLine> = emptyList(),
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
        Quant.parse(o.optJSONArray("quant")),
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

/** 同 Web seriesText (#1736, #2041): 有结论行先说今天每次操作的归一量 (不和昨天比) 与超红线的时段, 再接推算; 红只看结论行有没有变差。 */
private fun seriesText(s: CfTlSeries): Pair<String, Boolean> {
    val (p, danger) = projectionText(s)
    if (s.quant.isEmpty()) return p to danger
    return "${s.quant.joinToString("; ") { it.text }} · $p" to Quant.anyBad(s.quant)
}

private fun summaryOf(list: List<CfTlSeries>): String {
    val lines = list.flatMap { it.quant }
    (lines.firstOrNull { it.verdict == Quant.BAD } ?: lines.firstOrNull())?.let { return it.text }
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
    KitSegment(listOf(BUCKET_HOUR, BUCKET_HALF), bucket, { if (it == BUCKET_HOUR) "1 小时" else "30 分钟" }, { bucket = it }, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    val b = data.body
    val tl = timeline(b?.optJSONObject("timeline"))
    when {
        b == null && data.error.isNotEmpty() -> SettingsGroup { NoteRow(data.error, c.danger) }
        b == null -> SettingsGroup { KitLoading(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), rows = 1) }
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

/** 一个产品: 一行 (KitRow, 点开 / 收起), 结论放不限行的次行 (标题单行会截成 "…", #1736 同 Web 折叠摘要), 展开后每项一张数据卡。 */
@Composable
private fun ProductGroup(label: String, list: List<CfTlSeries>, tl: CfTimelineData, open0: Boolean, footer: String?) {
    var open by rememberSaveable(label) { mutableStateOf(open0) }
    SettingsGroup(label, footer = footer) {
        KitRow(
            "${list.size} 项 · 按时段", summaryOf(list), subLines = Int.MAX_VALUE, status = if (open) "收起" else "展开", statusColor = Aioa.colors.accent,
            lead = { GlassGlyph("gauge") }, onClick = { open = !open },
        )
    }
    if (open) Column(verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        AdaptiveGrid(list, minCell = 320.dp, maxCols = 2) { SeriesCard(it, tl) }
    }
}

/**
 * 一项 (数据卡, refs/grok-cards.png): 大数字是已用比例 (没有额度时是总量), 右边走势图:
 * 累计画到现在, 预计是强调色虚线, 额度是右端空心环; 存量类只画存量线。
 */
@Composable
private fun SeriesCard(s: CfTlSeries, tl: CfTimelineData) {
    val c = Aioa.colors
    val pal = chartPalette()
    val (_, danger) = seriesText(s)
    // 取不到的项 total 是默认 0, 大数字写 "-" 而不是假的 0.0 %
    val ratio = s.limit?.takeIf { it > 0 && s.unavailable == null }?.let { s.total / it }
    val value = if (s.unavailable != null) "-" else ratio?.let { String.format(Locale.US, "%.1f", it * PCT) } ?: amount(s.total, s.unit)
    val accent = if (danger) c.danger else pal.teal
    // 卡里的 caption 最多两行 (DataCard): 照旧只放满载推算; 可比的每句接在卡下一句一行, 换行显示全, 不截成 "…" (#1736)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        DataCard(
            "gauge", s.label, value, unit = if (ratio != null) "%" else "", meta = if (s.level) "当前" else "今天",
            delta = if (danger) "注意" else null, deltaTone = c.danger, caption = projectionText(s).first, accent = accent,
        ) { tint ->
            if (s.unavailable != null || s.points.isEmpty()) return@DataCard
            val cur = (s.points.size - 1).coerceAtLeast(0)
            val now = if (tl.count > 1) cur.toFloat() / (tl.count - 1) else 1f
            val ticks = listOf(ChartTick(0f, hm(tl.start)), ChartTick(now, "现在", now = true), ChartTick(1f, hm(tl.resetAt)))
            if (s.level) TrendChart(s.points, tint, lo = 0f, target = s.limit?.toFloat(), ticks = ticks, fmt = ::short)
            else TrendChart(
                s.cumulative.take(cur + 1), tint, now = now, plan = s.projected.drop(cur + 1).map { it ?: 0f }.takeIf { p -> p.isNotEmpty() && p.any { it > 0f } }.orEmpty(),
                target = s.limit?.toFloat(), lo = 0f, ticks = ticks, fmt = ::short,
            )
        }
        s.quant.forEach { Text(it.text, if (it.verdict == Quant.BAD) c.danger else c.textSecondary, 12, Modifier.padding(horizontal = 18.dp)) }
    }
}

private const val K = 1000f

/** 轴上的数: 大于一千写 "12k"。 */
private fun short(v: Float): String = if (v >= K) "${(v / K).toInt()}k" else v.toInt().toString()
