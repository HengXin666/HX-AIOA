package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.roundToLong

// 信息流条目的依据 (#666): data.feed.items[] 的 series / verdict / detail, 照协议 feed.ts 的 feedValueText / feedSeriesTimes / feedSeriesStats 移植,
// 与服务端单测, Web 读同一份样例 protocol/fixtures/feed/cards.json (FeedDeepTest); 服务端已校验, 这里只跳过认不出的
data class FeedRef(val value: Double, val label: String? = null)
data class FeedSeries(
    val values: List<Double>,
    val at: List<Long>? = null,
    val from: Long? = null,
    val to: Long? = null,
    val label: String? = null,
    val unit: String? = null,
    val currency: String? = null,
    val low: FeedRef? = null,
    val high: FeedRef? = null,
)
data class FeedVerdict(val text: String, val tone: String? = null, val note: String? = null)
data class FeedSeriesStats(val first: Double, val last: Double, val min: Double, val minAt: Int, val max: Double, val maxAt: Int, val change: Double)

object FeedDeep {
    private const val MIN_POINTS = 2
    private const val MAX_FRACTION = 2
    private const val PERCENT = 100
    private const val DAY_MS = 86_400_000L
    private const val DAYS_FOR_DATE = 2
    private val SIGN = mapOf("CNY" to "¥", "USD" to "$", "EUR" to "€", "JPY" to "¥", "GBP" to "£", "HKD" to "HK$")

    private fun JSONObject.s(k: String) = optString(k).trim().ifEmpty { null }
    private fun JSONObject.time(k: String) = optLong(k).takeIf { has(k) && it > 0 }
    private fun ref(o: JSONObject?) = o?.takeIf { it.has("value") }?.let { FeedRef(it.optDouble("value"), it.s("label")) }?.takeIf { it.value.isFinite() }

    fun series(o: JSONObject?): FeedSeries? {
        val arr = o?.optJSONArray("values") ?: return null
        val values = (0 until arr.length()).map { arr.optDouble(it) }
        if (values.size < MIN_POINTS || values.any { !it.isFinite() }) return null
        val at = o.optJSONArray("at")?.let { a -> (0 until a.length()).map { a.optLong(it) } }?.takeIf { it.size == values.size }
        return FeedSeries(values, at, o.time("from"), o.time("to"), o.s("label"), o.s("unit"), o.s("currency"), ref(o.optJSONObject("low")), ref(o.optJSONObject("high")))
    }

    fun verdict(o: JSONObject?): FeedVerdict? = o?.s("text")?.let { FeedVerdict(it, o.s("tone"), o.s("note")) }

    /** detail 原样留成 JSON 文本, 画的时候交给插件界面的解析。 */
    fun detail(a: JSONArray?): String? = a?.takeIf { it.length() > 0 }?.toString()

    /** 走势里的一个数: 有 currency 写成 "¥1,241", 否则 "1,241 GB"。 */
    fun valueText(s: FeedSeries, v: Double): String {
        val n = NumberFormat.getNumberInstance(Locale.CHINA).apply { maximumFractionDigits = MAX_FRACTION }.format(v)
        s.currency?.let { return "${SIGN[it] ?: "$it "}$n" }
        return s.unit?.let { "$n $it" } ?: n
    }

    /** 每个点的时刻: 逐点 at, 或 from / to 等距插值; 都没给是 null。 */
    fun times(s: FeedSeries): List<Long>? {
        s.at?.let { return it }
        val from = s.from ?: return null
        val to = s.to ?: return null
        val last = s.values.lastIndex
        return s.values.indices.map { i -> (from + (to - from).toDouble() * i / last).roundToLong() }
    }

    fun stats(s: FeedSeries): FeedSeriesStats {
        val v = s.values
        val min = v.min()
        val max = v.max()
        return FeedSeriesStats(v.first(), v.last(), min, v.indexOf(min), max, v.lastIndexOf(max), if (v.first() != 0.0) v.last() / v.first() - 1 else 0.0)
    }

    /** 0.09 -> "+9%"。 */
    fun pct(x: Double): String = (x * PERCENT).let { p -> "${if (p > 0) "+" else ""}${Math.round(p)}%" }

    /** 涨是 warning, 跌是 success (价格一类), 不变是 muted; 与 Web 同。 */
    fun changeTone(x: Double): String = when {
        x > 0 -> "warning"
        x < 0 -> "success"
        else -> "muted"
    }

    /** 时刻标签: 跨两天以上写 月-日, 否则写 时:分; 按本机时区。 */
    fun stamps(s: FeedSeries, zone: java.util.TimeZone = java.util.TimeZone.getDefault()): List<String>? {
        val ts = times(s) ?: return null
        val byDay = ts.last() - ts.first() >= DAYS_FOR_DATE * DAY_MS
        val cal = java.util.Calendar.getInstance(zone)
        return ts.map { t ->
            cal.timeInMillis = t
            if (byDay) "${cal.get(java.util.Calendar.MONTH) + 1}-${cal.get(java.util.Calendar.DAY_OF_MONTH)}"
            else "${cal.get(java.util.Calendar.HOUR_OF_DAY)}:${cal.get(java.util.Calendar.MINUTE).toString().padStart(2, '0')}"
        }
    }
}
