package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.LineChart
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Ring
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.kit.fmt
import com.hengxin.aioa.kit.Text as KText
import org.json.JSONArray
import org.json.JSONObject

// 阅读页正文里的 ```chart 围栏 (#896, 同 Web Markdown size="article" 与 HX-UI parseChartFence):
// 形状与校验同协议 feedChartIssue (type area / bar / gauge, x + series 1..5 + data 1..2000; gauge 要数字 value), 合格画图, 不合格原样当代码块。

val FEED_CHART_TYPES = listOf("area", "bar", "gauge")
private const val MAX_SERIES = 5
private const val MAX_POINTS = 2000
private const val GAUGE_MAX = 100.0
private val CHART_OPEN = Regex("^```chart[ \\t]*$")
private val FENCE_CLOSE = Regex("^```[ \\t]*$")

/** 一个 chart 围栏的 JSON 对不对: 对了给 null, 错了给一句原因 (文案同协议 feedChartIssue)。 */
fun feedChartIssue(raw: String): String? {
    val v = runCatching { JSONObject(raw.trim()) }.getOrNull() ?: return "JSON 解析不了"
    val type = v.opt("type")
    if (type !is String || type !in FEED_CHART_TYPES) return "type 只能是 ${FEED_CHART_TYPES.joinToString(" / ")}"
    if (type == "gauge") return if (v.opt("value") is Number) null else "gauge 需要数字 value"
    val x = v.opt("x")
    if (x !is String || x.isEmpty()) return "需要 x (横轴字段名)"
    val series = v.opt("series") as? JSONArray
    if (series == null || series.length() == 0 || series.length() > MAX_SERIES || (0 until series.length()).any { i -> (series.opt(i) as? JSONObject)?.opt("key").let { k -> k !is String || k.isEmpty() } }) return "series 需要 1 到 $MAX_SERIES 个 {key, label?}"
    val data = v.opt("data") as? JSONArray
    if (data == null || data.length() == 0 || data.length() > MAX_POINTS || (0 until data.length()).any { i -> data.opt(i) !is JSONObject }) return "data 需要 1 到 $MAX_POINTS 行对象"
    return null
}

/** 一条序列: 名字与每个横轴点的值 (缺值或不是数字的点跳过)。 */
data class FeedChartSeries(val label: String, val points: List<Pair<String, Double>>)

/** 解析好的图: gauge 只有 value / max; area / bar 有序列。 */
data class FeedChart(val type: String, val title: String?, val unit: String, val value: Double = 0.0, val max: Double = GAUGE_MAX, val label: String? = null, val series: List<FeedChartSeries> = emptyList())

/** 合格的围栏解析成图, 不合格给 null (调用方原样当代码块)。 */
fun feedChartOf(raw: String): FeedChart? {
    if (feedChartIssue(raw) != null) return null
    val v = JSONObject(raw.trim())
    val type = v.getString("type")
    val title = v.optString("title").ifBlank { null }
    val unit = v.optString("unit")
    if (type == "gauge") return FeedChart(type, title, unit, value = v.getDouble("value"), max = v.optDouble("max").takeIf { it.isFinite() && it > 0 } ?: GAUGE_MAX, label = v.optString("label").ifBlank { null })
    val x = v.getString("x")
    val data = v.getJSONArray("data").let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
    val series = v.getJSONArray("series").let { a -> (0 until a.length()).map { a.getJSONObject(it) } }.map { s ->
        val key = s.getString("key")
        FeedChartSeries(s.optString("label").ifBlank { key }, data.mapNotNull { row -> (row.opt(key) as? Number)?.let { n -> row.opt(x).toString() to n.toDouble() } })
    }
    return FeedChart(type, title, unit, series = series)
}

/** 正文一块: 普通 Markdown 或一张图。 */
sealed interface FeedMdBlock {
    data class Text(val md: String) : FeedMdBlock
    data class Chart(val chart: FeedChart) : FeedMdBlock
}

/** 把一段正文里合格的 ```chart 围栏拆成图块, 其余原样 (不合格的围栏留在文字里当代码块)。 */
fun feedMdBlocks(md: String): List<FeedMdBlock> {
    val out = mutableListOf<FeedMdBlock>()
    val text = StringBuilder()
    val lines = md.lines()
    var i = 0
    fun flush() { text.toString().trim('\n').takeIf { it.isNotBlank() }?.let { out += FeedMdBlock.Text(it) }; text.clear() }
    while (i < lines.size) {
        val close = if (CHART_OPEN.matches(lines[i])) (i + 1 until lines.size).firstOrNull { FENCE_CLOSE.matches(lines[it]) } else null
        val chart = close?.let { feedChartOf(lines.subList(i + 1, it).joinToString("\n")) }
        if (close != null && chart != null) {
            flush()
            out += FeedMdBlock.Chart(chart)
            i = close + 1
        } else {
            text.append(lines[i]).append('\n')
            i++
        }
    }
    flush()
    return out
}

private val BAR_H = 10.dp
private val GAUGE = 96.dp
private val LABEL_W = 72.dp

/** 画一张围栏图: 标题一行, area 用 kit 折线面积图 (每条序列一张), bar 横向条, gauge 圆环。 */
@Composable
fun FeedChartView(ch: FeedChart, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val pal = chartPalette()
    Column(modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        ch.title?.let { KText(it, c.text, 14, weight = FontWeight.Medium, maxLines = 2) }
        when (ch.type) {
            "gauge" -> Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Ring((ch.value / ch.max).toFloat().coerceIn(0f, 1f), pal.primary, Modifier.size(GAUGE)) {
                    KText(fmt(ch.value.toFloat()), c.text, 20, weight = FontWeight.SemiBold)
                }
                Column {
                    ch.label?.let { KText(it, c.text, 13) }
                    KText("${fmt(ch.value.toFloat())} / ${fmt(ch.max.toFloat())} ${ch.unit}".trim(), c.textSecondary, 12)
                }
            }
            "bar" -> Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val top = ch.series.flatMap { s -> s.points.map { it.second } }.maxOrNull()?.takeIf { it > 0 } ?: 1.0
                ch.series.forEachIndexed { si, s ->
                    if (ch.series.size > 1) KText(s.label, c.textSecondary, 12)
                    s.points.forEach { (label, v) ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            KText(label, c.textSecondary, 12, Modifier.width(LABEL_W))
                            Box(Modifier.weight(1f).height(BAR_H).clip(RoundedCornerShape(BAR_H / 2)).background(pal.grid)) {
                                Box(Modifier.fillMaxWidth((v / top).toFloat().coerceIn(0f, 1f)).fillMaxHeight().background(pal.series[si % pal.series.size]))
                            }
                            KText("${fmt(v.toFloat())}${ch.unit}", c.text, 12)
                        }
                    }
                }
            }
            else -> ch.series.forEachIndexed { si, s ->
                if (ch.series.size > 1) KText(s.label, c.textSecondary, 12, Modifier.padding(top = 6.dp))
                LineChart(s.points.map { (l, v) -> Point(l, v.toFloat()) }, ch.unit, Modifier.padding(top = 8.dp), nice = true, color = pal.series[si % pal.series.size])
            }
        }
    }
}
