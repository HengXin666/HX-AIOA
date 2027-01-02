package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.Quant
import com.hengxin.aioa.proto.QuantLine
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.DataCard
import com.hengxin.hxui.DataTone
import com.hengxin.hxui.StatTrendCard
import com.hengxin.hxui.Text
import com.hengxin.hxui.stillToneOf
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// CF 额度按时段的一项 (#215): 解码与走势卡画法, 无状态, App 与 :ui 桌面截图共编; 取数与分组在 app/src/main 的 CfTimelineSection。
private const val PCT = 100.0
private const val WARN = 0.8
private const val BYTES = "B"
private const val KIB = 1024.0

internal fun bytes(v: Long): String {
    var x = v.toDouble()
    var unit = "B"
    for (u in "KMGT") {
        if (x < KIB) break
        x /= KIB
        unit = "${u}B"
    }
    return String.format(Locale.US, "%.1f %s", x, unit)
}

internal class CfTlSeries(
    val product: String, val label: String, val unit: String, val level: Boolean, val limit: Double?, val total: Double,
    val points: List<Float>, val cumulative: List<Float>, val projected: List<Float?>,
    val ratio: Double?, val endOfDay: Double?, val overAt: Long?, val over: Boolean, val unavailable: String?,
    val quant: List<QuantLine> = emptyList(),
)

internal class CfTimelineData(val start: Long, val bucketMs: Long, val count: Int, val resetAt: Long, val at: Long, val series: List<CfTlSeries>)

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

internal fun timeline(o: JSONObject?): CfTimelineData? = o?.let { t ->
    val arr = t.optJSONArray("series")
    CfTimelineData(t.optLong("start"), t.optLong("bucketMs"), t.optInt("count"), t.optLong("resetAt"), t.optLong("at"), (0 until (arr?.length() ?: 0)).mapNotNull { arr?.optJSONObject(it) }.map(::series))
}

internal fun hm(ms: Long) = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ms))

private fun amount(v: Double, unit: String): String = when {
    unit == BYTES -> bytes(v.toLong())
    v % 1.0 == 0.0 -> String.format(Locale.US, "%,.0f %s", v, unit)
    else -> String.format(Locale.US, "%,.1f %s", v, unit)
}

private fun pct(v: Double, limit: Double?) = if (limit != null && limit > 0) String.format(Locale.US, "%.1f%%", v / limit * PCT) else ""

/** 一句话的推算, 与 Web projectionText 同义; second: 是否标红。 */
internal fun projectionText(s: CfTlSeries): Pair<String, Boolean> {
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
internal fun seriesText(s: CfTlSeries): Pair<String, Boolean> {
    val (p, danger) = projectionText(s)
    if (s.quant.isEmpty()) return p to danger
    return "${s.quant.joinToString("; ") { it.text }} · $p" to Quant.anyBad(s.quant)
}

internal fun summaryOf(list: List<CfTlSeries>): String {
    val lines = list.flatMap { it.quant }
    (lines.firstOrNull { it.verdict == Quant.BAD } ?: lines.firstOrNull())?.let { return it.text }
    val top = list.filter { it.unavailable == null && it.limit != null }
        .maxByOrNull { if (it.level) it.total / it.limit!! else it.ratio ?: 0.0 }
    return top?.let { "${it.label}: ${projectionText(it).first}" } ?: list.firstNotNullOfOrNull { it.unavailable }.orEmpty()
}

/**
 * 一项 (库件走势卡, 同 v4 展板 CF 额度): 大数字是已用比例 (没有额度时是总量), 说明是满载推算, 走势铺满卡宽:
 * 累计类画到现在的累计, 存量类画存量; 过 80% / 90% 或推算会超才着色 (静), 按住读那一格的时刻。
 */
@Composable
internal fun SeriesCard(s: CfTlSeries, tl: CfTimelineData, pinned: Int? = null) {
    val c = Aioa.colors
    val (_, danger) = seriesText(s)
    // 取不到的项 total 是默认 0, 大数字写 "-" 而不是假的 0.0 %
    val ratio = s.limit?.takeIf { it > 0 && s.unavailable == null }?.let { s.total / it }
    val value = if (s.unavailable != null) "-" else ratio?.let { String.format(Locale.US, "%.1f", it * PCT) } ?: amount(s.total, s.unit)
    val tone = when {
        danger -> DataTone.Critical
        ratio != null -> stillToneOf(ratio.toFloat())
        else -> DataTone.Neutral
    }
    val cur = (s.points.size - 1).coerceAtLeast(0)
    val values = if (s.level) s.points else s.cumulative.take(cur + 1)
    // 卡里的说明只放满载推算; 可比的每句接在卡下一句一行, 换行显示全, 不截成 "…" (#1736)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (s.unavailable != null || values.size < 2) DataCard("gauge", s.label, value, unit = if (ratio != null) "%" else "", meta = if (s.level) "当前" else "今天", caption = projectionText(s).first)
        else StatTrendCard(
            values, value, label = s.label, unit = if (ratio != null) "%" else "", caption = projectionText(s).first,
            axis = listOf(hm(tl.start), "现在", hm(tl.resetAt)), range = if (s.level) "当前" else "今天", fmt = ::short,
            at = { i -> hm(tl.start + i * tl.bucketMs) }, tone = tone, pinned = pinned,
        )
        s.quant.forEach { Text(it.text, if (it.verdict == Quant.BAD) c.danger else c.textSecondary, 12, Modifier.padding(horizontal = 18.dp)) }
    }
}

private const val K = 1000f

/** 轴上的数: 大于一千写 "12k"。 */
private fun short(v: Float): String = if (v >= K) "${(v / K).toInt()}k" else v.toInt().toString()
