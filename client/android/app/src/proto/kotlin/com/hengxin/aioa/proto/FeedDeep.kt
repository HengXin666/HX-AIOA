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
/** 金句 (#663, 同协议 FeedQuote): 原帖或回复里最有用的一句原话, where 是出处 (如 "23 楼")。 */
data class FeedQuote(val text: String, val where: String? = null)
data class FeedSeriesStats(val first: Double, val last: Double, val min: Double, val minAt: Int, val max: Double, val maxAt: Int, val change: Double)

object FeedDeep {
    private const val MIN_POINTS = 2
    /** 走势最少几个点才画图 (#1151, 同协议 FEED_SERIES_MIN): 接口现在拒收更少的, 库里的旧数据两端都不画, 当没有走势。 */
    const val SERIES_MIN = 7
    private const val MAX_FRACTION = 2
    private const val PERCENT = 100
    private const val PERMILLE = 1000
    private const val TEN = 10L
    private const val STEP_INT_FROM = 100L
    private const val RECENT_PART = 4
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

    /** 这条走势够不够画图 (同协议 feedSeriesDrawable): 点数不少于 [SERIES_MIN]。 */
    fun drawable(s: FeedSeries?): Boolean = (s?.values?.size ?: 0) >= SERIES_MIN

    fun verdict(o: JSONObject?): FeedVerdict? = o?.s("text")?.let { FeedVerdict(it, o.s("tone"), o.s("note")) }

    fun quote(o: JSONObject?): FeedQuote? = o?.s("text")?.let { FeedQuote(it, o.s("where")) }

    // 注意力分层 (#663, 同协议 FEED_ATTENTIONS): 认不出的当没写
    const val ATTENTION_INTERRUPT = "interrupt"
    const val ATTENTION_GLANCE = "glance"
    const val ATTENTION_DEEP = "deep"
    private val ATTENTIONS = setOf(ATTENTION_INTERRUPT, ATTENTION_GLANCE, ATTENTION_DEEP)

    fun attention(s: String?): String? = s?.trim()?.takeIf { it in ATTENTIONS }

    // 卡片样子 (#710, 打断卡的值是 interrupt; 同协议 FEED_SHAPES / FEED_SHAPE_LABEL / feedShape): 两端照它排版, 与样例 cards.json 的 shapes 核对 (FeedDeepTest)
    const val SHAPE_ALERT = "interrupt"
    const val SHAPE_TREND = "trend"
    const val SHAPE_VERDICT = "verdict"
    const val SHAPE_DEEP = "deep"
    const val SHAPE_BRIEF = "brief"
    val SHAPE_LABEL = mapOf(SHAPE_ALERT to "要你处理", SHAPE_TREND to "走势", SHAPE_VERDICT to "判断", SHAPE_DEEP to "深读", SHAPE_BRIEF to "一眼")

    /** 一条该画成哪种卡: 写了 interrupt 是打断; 否则有走势是走势卡, 有判词是判断卡, 有详情或写了 deep 是深读卡, 其余是一眼看完的简讯。 */
    fun shape(attention: String?, series: FeedSeries?, verdict: FeedVerdict?, detail: String?): String = when {
        attention == ATTENTION_INTERRUPT -> SHAPE_ALERT
        drawable(series) -> SHAPE_TREND
        verdict != null -> SHAPE_VERDICT
        detail != null || attention == ATTENTION_DEEP -> SHAPE_DEEP
        else -> SHAPE_BRIEF
    }

    // 深读 (#663) 点开直接去原站, 不做二次总结 (同协议 FEED_DEEP_OPEN); 推送方给的依据是次要的, 在过渡层里
    const val DEEP_OPEN = "读原文"

    /** 依据的段数: "依据 · N 段", 没有详情节点只写 "依据" (同协议 feedBasisLabel)。 */
    fun basisLabel(detail: String?): String {
        val n = detail?.let { runCatching { JSONArray(it).length() }.getOrNull() } ?: 0
        return if (n > 0) "依据 · $n 段" else "依据"
    }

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

    /** 第 i 个点叫什么 (同协议 feedPointName): 有时刻写时刻, 没有就 "最新" "最早" "3 次前", 不写 "第 N 个点"。 */
    fun pointName(n: Int, i: Int, stamp: String?): String = stamp ?: when (i) {
        n - 1 -> "最新"
        0 -> "最早"
        else -> "${n - 1 - i} 次前"
    }

    /** 第 i 个点比前一个点 (环比, 同协议 feedStepChange); 第一个点或前一个是 0 时为 null。 */
    fun stepChange(s: FeedSeries, i: Int): Double? = s.values.getOrNull(i - 1)?.takeIf { it != 0.0 }?.let { s.values[i] / it - 1 }

    /** 读数一行 (同协议 feedPointTip): "12-03 · 到手价 ¥989 · 环比 -6.8%"。 */
    fun pointTip(s: FeedSeries, i: Int, stamp: String?): String =
        listOfNotNull(pointName(s.values.size, i, stamp), "${s.label ?: "数值"} ${valueText(s, s.values[i])}", stepText(s, i)).joinToString(" · ")

    /** 读数里的环比一段 (同协议 feedStepText): "环比 +0.6%", 第一个点没有; 卡片气泡与过渡层大图共用。 */
    fun stepText(s: FeedSeries, i: Int): String? = stepChange(s, i)?.let { "环比 ${stepPct(it)}" }

    /** 环比的写法 (#727, 同协议 feedStepPct): 10% 以内保留一位小数, 以上取整, 舍入后为 0 写 "持平"。 */
    fun stepPct(x: Double): String {
        val tenth = Math.round(x * PERMILLE)
        if (tenth == 0L) return "持平"
        val sign = if (tenth > 0) "+" else "-"
        val abs = kotlin.math.abs(tenth)
        return if (abs < STEP_INT_FROM) "$sign${abs / TEN}.${abs % TEN}%" else "$sign${Math.round(kotlin.math.abs(x) * PERCENT)}%"
    }

    /** 近段变化 (同协议 feedRecentChange): 最后一个点比四分之一长度之前的点 (至少前一个点)。 */
    fun recentChange(s: FeedSeries): Double {
        val v = s.values
        val last = v.lastIndex
        val from = v[maxOf(0, last - maxOf(1, (last + RECENT_PART - 1) / RECENT_PART))]
        return if (from != 0.0) v[last] / from - 1 else 0.0
    }

    /** 走势标记的语气 (#727, 同协议 feedTrendTone): 近段回落是 success, 否则跟判词语气, 没有判词是 muted。 */
    fun trendTone(s: FeedSeries, verdict: FeedVerdict?): String =
        if (recentChange(s) < 0) "success" else verdict?.tone?.takeIf { it != "default" } ?: "muted"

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
            // 都补零, 同 Web monthDay / clock 与卡片上的 feedTime
            if (byDay) "${pad2(cal.get(java.util.Calendar.MONTH) + 1)}-${pad2(cal.get(java.util.Calendar.DAY_OF_MONTH))}"
            else "${pad2(cal.get(java.util.Calendar.HOUR_OF_DAY))}:${pad2(cal.get(java.util.Calendar.MINUTE))}"
        }
    }

    private fun pad2(n: Int): String = n.toString().padStart(2, '0')
}
