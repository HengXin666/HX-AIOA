package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import kotlin.math.abs
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.ChartRef
import com.hengxin.hxui.KitFact
import com.hengxin.hxui.KitFacts
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitStat
import com.hengxin.hxui.KitStats
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.LineChart
import com.hengxin.hxui.MiniSpark
import com.hengxin.hxui.SparkRef
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PluginViewBody
import com.hengxin.hxui.Point
import com.hengxin.aioa.kit.PvHost
import com.hengxin.hxui.color
import com.hengxin.hxui.Text as KText
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedSeries
import com.hengxin.aioa.proto.FeedVerdict
import com.hengxin.aioa.ui.pview.PvJson
import org.json.JSONArray

// 信息流条目的依据 (#666, 同 Web FeedDetail): 卡片上判词标签 (切点 ui.feed.verdict) 与迷你走势 (ui.feed.series), 过渡层里展开区 (ui.feed.detail):
// 判词提示, 关键数字, 折线与只读详情; 插件与内部的皮按 id 改写或整个替换。低点 / 高点处处叫 "最低" / "最高", 推送方给的参考线名只画在图里
const val POINT_FEED_DETAIL = "ui.feed.detail"
const val POINT_FEED_SERIES = "ui.feed.series"
const val POINT_FEED_VERDICT = "ui.feed.verdict"
const val POINT_FEED_OPEN = "ui.feed.open"
private val SPARK_H = 32.dp
private val CHART_H = 180.dp
private const val NO_UNIT = ""
private const val LOW = "最低"
private const val HIGH = "最高"
private const val VERDICT_ICON = "lightbulb"

private fun toneOf(key: String?): KitTone = KitTone.entries.firstOrNull { it.key == key } ?: KitTone.Default

/** 走势线色: 判词语气色, 没有判词是主色; 卡片迷你图与过渡层大图同一种 (#727, 同 Web seriesColor)。 */
private fun seriesTone(verdict: FeedVerdict?): KitTone = toneOf(verdict?.tone).takeIf { it != KitTone.Default } ?: KitTone.Primary

/** detail 的 JSON 文本转成插件界面; 认不出的节点跳过 (同插件界面)。 */
fun feedDetailView(detail: String?): PluginView? = detail?.let { runCatching { PluginView(null, PvJson.nodes(JSONArray(it))) }.getOrNull() }?.takeIf { it.nodes.isNotEmpty() }

/**
 * 切点 ui.feed.open 的安卓 core: 实现: 条目详情里点链接或图片 ([image] 区分); 链接交给 [browse] (App 的内置浏览器) 并返回 true,
 * 图片返回 false 交回 KitMedia 用 KitImageViewer 看大图 (image.md)。插件可改链接去向或接管图片。
 */
fun feedOpen(url: String, image: Boolean, browse: (String) -> Unit): Boolean {
    if (image) return false
    browse(url)
    return true
}

/** 判词标签: 与 Web 同一种件 (#600): 中性描边胶囊, 语义色只在圆点。 */
@Composable
fun FeedVerdictTag(v: FeedVerdict) = Point(POINT_FEED_VERDICT) { KitTagChip(KitTag(v.text), toneOf(v.tone).color(Aioa.colors.textSecondary)) }

/**
 * 卡片上: 迷你走势 + 起止日期 + 现在 / 最低 / 最高 / 变化 (同 Web SeriesMini)。迷你走势起点空心, 最低点绿, 最后实心, 参考线 (目标价等) 虚线;
 * 能读数 (#710): 按住或横向拖动出竖线与单行气泡 "日期 · 名称 数值 · 环比", 气泡在图顶留出的一条里, 不盖图外的字; 竖滑照常滚动, 点一下同点卡片 ([onTap]); [pinned] 固定读第几个点 (截图用)。
 */
@Composable
fun FeedSeriesMini(s: FeedSeries, verdict: FeedVerdict?, modifier: Modifier = Modifier, pinned: Int? = null, onTap: (() -> Unit)? = null) = Point(POINT_FEED_SERIES) {
    val st = FeedDeep.stats(s)
    val stamps = remember(s) { FeedDeep.stamps(s) }
    val n = s.values.size
    val c = Aioa.colors
    val tone = seriesTone(verdict)
    // 参考线只画与最低 / 最高不重合的 (目标价一类), 同 Web
    val refs = listOfNotNull(s.low, s.high).filter { r -> r.value != st.min && r.value != st.max }.map { r -> SparkRef(r.value.toFloat(), listOfNotNull(r.label, FeedDeep.valueText(s, r.value)).joinToString(" ")) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        MiniSpark(
            s.values.map { it.toFloat() }, tone.color(), Modifier.fillMaxWidth(), height = SPARK_H, plain = true,
            tip = { i -> FeedDeep.pointTip(s, i, stamps?.getOrNull(i)) }, pinned = pinned, onTap = onTap, refs = refs, lowAt = st.minAt,
        )
        stamps?.let { ts ->
            Row(Modifier.fillMaxWidth()) {
                KText(FeedDeep.pointName(n, 0, ts.first()), c.textSecondary, 11)
                Spacer(Modifier.weight(1f))
                KText(FeedDeep.pointName(n, n - 1, ts.last()), c.textSecondary, 11)
            }
        }
        KitFacts(
            listOf(
                KitFact(s.label ?: "现在", FeedDeep.valueText(s, st.last)),
                KitFact(LOW, FeedDeep.valueText(s, st.min), KitTone.Success),
                KitFact(HIGH, FeedDeep.valueText(s, st.max)),
                KitFact("变化", FeedDeep.pct(st.change), toneOf(FeedDeep.changeTone(st.change))),
            ),
        )
    }
}

/** 过渡层里: 判词提示 (中性卡, 灯泡图标与标题上语气色), 关键数字, 折线 (按住读数, 参考线, 现价标数), 推送方给的详情节点; 链接与图片经 host (切点 ui.feed.open)。 */
@Composable
fun FeedDetailView(series: FeedSeries?, verdict: FeedVerdict?, detail: PluginView?, host: PvHost, modifier: Modifier = Modifier) {
    Point(POINT_FEED_DETAIL) {
        Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            verdict?.note?.let { KitNotice(it, toneOf(verdict.tone), title = "建议: ${verdict.text}", icon = VERDICT_ICON) }
            series?.let { s -> SeriesBlock(s, verdict) }
            detail?.let { PluginViewBody(it, host) }
        }
    }
}

@Composable
private fun SeriesBlock(s: FeedSeries, verdict: FeedVerdict?) {
    val st = FeedDeep.stats(s)
    val stamps = FeedDeep.stamps(s)
    val at = { i: Int -> stamps?.getOrNull(i)?.let { " $it" }.orEmpty() }
    val text = { v: Float -> FeedDeep.valueText(s, v.toDouble()) }
    // 走势跨度一行 (#853): "到手价 · 近 6 个月", 同一条历次推送已在 feedItems 里并成一条
    feedTrendCaption(s)?.let { KText(it, Aioa.colors.textSecondary, 12) }
    // 与 Web 同四格: 现在, 最低 (日期), 最高 (日期), 比起点; 手机宽度两行两格
    KitStats(
        listOf(
            KitStat(FeedDeep.valueText(s, st.last), s.label ?: "现在"),
            KitStat(FeedDeep.valueText(s, st.min), "$LOW${at(st.minAt)}", KitTone.Success),
            KitStat(FeedDeep.valueText(s, st.max), "$HIGH${at(st.maxAt)}", KitTone.Danger),
            KitStat(FeedDeep.pct(st.change), "比起点", toneOf(FeedDeep.changeTone(st.change))),
        ),
    )
    val refs = listOfNotNull(
        s.low?.let { ChartRef(it.value.toFloat(), it.label ?: LOW, KitTone.Success.color()) },
        s.high?.let { ChartRef(it.value.toFloat(), it.label ?: HIGH, KitTone.Danger.color()) },
    )
    // 横着拖是在图上读数 (#1151): 阅读页左右滑换篇 / 收回会把这一拖抢走, 气泡一闪就跟着页面滑走; 横拖过阈值后图把这一拖留给自己, 竖滑照常滚正文
    Box(Modifier.fillMaxWidth().keepHorizontalDrag()) {
        FeedLineChart(s, verdict, refs, text, st, stamps)
    }
}

@Composable
private fun FeedLineChart(s: FeedSeries, verdict: FeedVerdict?, refs: List<ChartRef>, text: (Float) -> String, st: com.hengxin.aioa.proto.FeedSeriesStats, stamps: List<String>?) {
    LineChart(
        s.values.mapIndexed { i, v -> com.hengxin.hxui.Point(FeedDeep.pointName(s.values.size, i, stamps?.getOrNull(i)), v.toFloat()) },
        NO_UNIT,
        height = CHART_H,
        refs = refs,
        yFormat = text,
        nice = true,
        endLabel = FeedDeep.valueText(s, st.last),
        color = seriesTone(verdict).color(),
    )
}

/**
 * 手指在这块上横着拖 (横向位移先过 touchSlop 且大于竖向) 时把这一拖吃掉, 外层的横滑 (阅读页换篇 / 收回) 不再接手;
 * 里面的图在吃掉之前已经读到了这次移动, 读数照常跟手。竖向先过阈值就放手, 交给外层滚动; 鼠标不处理 (悬停读数本来就不拖)。
 */
internal fun Modifier.keepHorizontalDrag(): Modifier = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        if (down.type == PointerType.Mouse) return@awaitEachGesture
        val slop = viewConfiguration.touchSlop
        var total = Offset.Zero
        var mine = false
        while (true) {
            val c = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
            if (!c.pressed) break
            if (!mine) {
                total += c.positionChange()
                if (abs(total.x) > slop && abs(total.x) > abs(total.y)) mine = true
                else if (abs(total.y) > slop) break
            }
            if (mine) c.consume()
        }
    }
}
