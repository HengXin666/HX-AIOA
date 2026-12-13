package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitStat
import com.hengxin.aioa.kit.KitStats
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.LineChart
import com.hengxin.aioa.kit.MiniSpark
import com.hengxin.aioa.kit.PluginView
import com.hengxin.aioa.kit.PluginViewBody
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.PvHost
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.color
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedSeries
import com.hengxin.aioa.proto.FeedVerdict
import com.hengxin.aioa.ui.pview.PvJson
import org.json.JSONArray

// 信息流条目的依据 (#666, 同 Web FeedDetail): 卡片上判词标签与迷你走势, 过渡层里判词提示, 关键数字, 折线与只读详情;
// 展开区是具名切点 ui.feed.detail, 插件与内部的皮能改写或整个替换
const val POINT_FEED_DETAIL = "ui.feed.detail"
private val SPARK_H = 32.dp
private val CHART_H = 180.dp
private const val NO_UNIT = ""

private fun toneOf(key: String?): KitTone = KitTone.entries.firstOrNull { it.key == key } ?: KitTone.Default

/** detail 的 JSON 文本转成插件界面; 认不出的节点跳过 (同插件界面)。 */
fun feedDetailView(detail: String?): PluginView? = detail?.let { runCatching { PluginView(null, PvJson.nodes(JSONArray(it))) }.getOrNull() }?.takeIf { it.nodes.isNotEmpty() }

/** 判词标签: 与状态标签同款, 颜色按 tone。 */
@Composable
fun FeedVerdictTag(v: FeedVerdict) = SoftTag(v.text, toneOf(v.tone).color(Aioa.colors.textSecondary))

/** 卡片上: 迷你走势 + 现在 / 区间低点 / 变化。 */
@Composable
fun FeedSeriesMini(s: FeedSeries, verdict: FeedVerdict?, modifier: Modifier = Modifier) {
    val st = FeedDeep.stats(s)
    val tone = toneOf(verdict?.tone).takeIf { it != KitTone.Default } ?: KitTone.Primary
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        MiniSpark(s.values.map { it.toFloat() }, tone.color(), Modifier.fillMaxWidth(), height = SPARK_H, plain = true)
        KitFacts(
            listOf(
                KitFact(s.label ?: "现在", FeedDeep.valueText(s, st.last)),
                KitFact("区间低点", FeedDeep.valueText(s, st.min)),
                KitFact("变化", FeedDeep.pct(st.change), toneOf(FeedDeep.changeTone(st.change))),
            ),
        )
    }
}

/** 过渡层里: 判词提示, 关键数字, 折线 (按住读数) 与参考线, 推送方给的详情节点; 链接与图片经 host.open。 */
@Composable
fun FeedDetailView(series: FeedSeries?, verdict: FeedVerdict?, detail: PluginView?, host: PvHost, modifier: Modifier = Modifier) {
    Point(POINT_FEED_DETAIL) {
        Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            verdict?.note?.let { KitNotice(it, toneOf(verdict.tone), title = "建议: ${verdict.text}") }
            series?.let { s -> SeriesBlock(s) }
            detail?.let { PluginViewBody(it, host) }
        }
    }
}

@Composable
private fun SeriesBlock(s: FeedSeries) {
    val st = FeedDeep.stats(s)
    val stamps = FeedDeep.stamps(s)
    // 手机宽度一排放三格; 变化已在卡片上, 低点高点的日期看折线
    KitStats(
        listOf(
            KitStat(FeedDeep.valueText(s, st.last), s.label ?: "现在"),
            KitStat(FeedDeep.valueText(s, st.min), "区间低点", KitTone.Success),
            KitStat(FeedDeep.valueText(s, st.max), "区间高点", KitTone.Danger),
        ),
    )
    LineChart(s.values.mapIndexed { i, v -> Point(stamps?.get(i) ?: "${i + 1}", v.toFloat()) }, NO_UNIT, height = CHART_H)
    val refs = listOfNotNull(
        s.low?.let { KitFact(it.label ?: "低点", FeedDeep.valueText(s, it.value), KitTone.Success) },
        s.high?.let { KitFact(it.label ?: "高点", FeedDeep.valueText(s, it.value), KitTone.Danger) },
    )
    if (refs.isNotEmpty()) KitFacts(refs)
}
