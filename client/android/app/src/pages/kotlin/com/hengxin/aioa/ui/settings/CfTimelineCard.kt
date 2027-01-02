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
import com.hengxin.hxui.Point
import com.hengxin.hxui.StatTrendCard
import com.hengxin.hxui.Text
import com.hengxin.hxui.statCompact
import com.hengxin.hxui.statUnitText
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
 * 一张走势卡的数, 全按同一个口径 (#2478 之后的走势卡: 大数字, 走势, 按住读数, 纵轴, 右上两行读的是同一组数):
 * 有额度时是占全天额度的百分比 (大数字写 "16.8" + "%", 走势与读数也是 %), 没额度时是原单位 (缩写数 + 单位, 字节按量级折成 KB / MB)。
 * 累计类第 i 格是到这一格结束时的累计, 读数时刻写格末, 最后一格写 "现在"; 存量类写格起点。
 */
internal class CfFace(
    val values: List<Float>, val value: String, val unit: String, val fmt: (Float) -> String,
    val side: List<Pair<String, String>>, val at: (Int) -> String, val axis: List<String>,
)

private const val NOW = "现在"

object CfTimelineCards {
    /** 切点: 额度页按时段的一项; core: 是下面的 [SeriesCard] (数按 [cfFace] 的口径)。 */
    const val POINT = "ui.settings.cf.series"
}
private val BYTE_UNITS = listOf("B", "KB", "MB", "GB", "TB")

/** 字节按最大值选一个量级, 整卡同一个单位。 */
private fun byteScale(max: Double): Pair<Double, String> {
    var div = 1.0
    var i = 0
    while (i < BYTE_UNITS.lastIndex && max / div >= KIB) { div *= KIB; i++ }
    return div to BYTE_UNITS[i]
}

private fun one(v: Float): String = String.format(Locale.US, "%.1f", v)

internal fun cfFace(s: CfTlSeries, tl: CfTimelineData): CfFace {
    val cur = (s.points.size - 1).coerceAtLeast(0)
    val raw = if (s.level) s.points else s.cumulative.take(cur + 1)
    val ratio = s.limit?.takeIf { it > 0 && s.unavailable == null }
    val at = { i: Int -> if (i >= raw.lastIndex) NOW else hm(tl.start + (if (s.level) i else i + 1) * tl.bucketMs) }
    val axis = if (raw.size < 2) emptyList() else listOf(at(0), at(raw.lastIndex / 2), NOW)
    val used = { v: Double -> if (s.unit == BYTES) bytes(v.toLong()) else statUnitText(statCompact(v.toFloat()), s.unit) }
    return when {
        s.unavailable != null -> CfFace(raw, "-", "", ::one, emptyList(), at, axis)
        ratio != null -> CfFace(
            raw.map { (it / ratio * PCT).toFloat() }, one((s.total / ratio * PCT).toFloat()), "%", ::one,
            listOf("已用" to used(s.total), "额度" to used(ratio)), at, axis,
        )
        s.unit == BYTES -> {
            val (div, u) = byteScale(maxOf(s.total, raw.maxOrNull()?.toDouble() ?: 0.0))
            CfFace(raw.map { (it / div).toFloat() }, one((s.total / div).toFloat()), u, ::one, emptyList(), at, axis)
        }
        else -> CfFace(raw, statCompact(s.total.toFloat()), s.unit, ::statCompact, emptyList(), at, axis)
    }
}

/**
 * 一项 (库件走势卡, 同 v4 展板 CF 额度): 数按 [cfFace] 的口径, 说明是满载推算, 走势铺满卡宽:
 * 累计类画到现在的累计, 存量类画存量; 过 80% / 90% 或推算会超才着色 (静), 按住读那一格的时刻。
 */
@Composable
internal fun SeriesCard(s: CfTlSeries, tl: CfTimelineData, pinned: Int? = null) = Point(CfTimelineCards.POINT) {
    val c = Aioa.colors
    val (_, danger) = seriesText(s)
    val f = cfFace(s, tl)
    val ratio = s.limit?.takeIf { it > 0 && s.unavailable == null }?.let { s.total / it }
    val tone = when {
        danger -> DataTone.Critical
        ratio != null -> stillToneOf(ratio.toFloat())
        else -> DataTone.Neutral
    }
    // 卡里的说明只放满载推算; 可比的每句接在卡下一句一行, 换行显示全, 不截成 "…" (#1736)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (s.unavailable != null || f.values.size < 2) DataCard("gauge", s.label, f.value, unit = f.unit, meta = if (s.level) "当前" else "今天", caption = projectionText(s).first)
        else StatTrendCard(
            f.values, f.value, label = s.label, unit = f.unit, caption = projectionText(s).first,
            axis = f.axis, range = if (s.level) "当前" else "今天", side = f.side, fmt = f.fmt,
            at = f.at, tone = tone, pinned = pinned,
        )
        s.quant.forEach { Text(it.text, if (it.verdict == Quant.BAD) c.danger else c.textSecondary, 12, Modifier.padding(horizontal = 18.dp)) }
    }
}
