package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaShape
import com.hengxin.aioa.kit.KitCoverImage
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.MiniSpark
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Point
import com.hengxin.hxui.color
import com.hengxin.hxui.pressable
import com.hengxin.hxui.textColor
import com.hengxin.hxui.Text as KText
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedSeries
import com.hengxin.aioa.proto.FeedStream

// 信息流一行 (#853, 切点 ui.feed.card): 主人原话 "消息乱七八糟的, 能不能对齐一下, 做得简洁有重点, 让人有刷起来的欲望"。
// 墙改成单列, 每行同一个骨架, 左缘对齐: 来源 · 时间 → 两行标题 → 一句重点 (判词 + 理由, 没有判词就一行摘要) → 走势条 (现价, 涨跌, 跨度, 迷你走势);
// 有封面图时右侧一张固定大小的小图; 不放标签, 徽章, 关联, 按钮, 计数; 反馈在长按的同一份菜单里。条目之间只用分隔线 (同文章行)。
private const val SEP = " · "
private const val DIM_ALPHA = 0.5f
private val THUMB_W = 96.dp
private val THUMB_H = 72.dp
private val SPARK_H = 36.dp
private val THUMB = RoundedCornerShape(AioaShape.tag)

private fun toneOf(key: String?): KitTone = KitTone.entries.firstOrNull { it.key == key } ?: KitTone.Default

/** 一行的重点 (同 Web feedKeyLine): 有判词写 "判词 · 理由", 否则摘要; 都没有是 null。 */
fun feedKeyLine(it: FeedItem): String? = it.verdict?.let { v -> listOfNotNull(v.text, v.note).joinToString(SEP) } ?: it.summary

/** 走势条上的跨度与涨跌 (#853): "到手价 · 近 6 个月"; 没有时刻只写标签。 */
fun feedTrendCaption(s: FeedSeries): String? = listOfNotNull(s.label, FeedStream.spanText(s)).joinToString(SEP).ifEmpty { null }

@Composable
fun FeedRow(it: FeedItem, marks: FeedMarkStore, onOpen: () -> Unit) = Point(POINT_FEED_CARD) {
    val c = Aioa.colors
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val dead = marks.status(it) == ST_DEAD
    val siteIcon = LocalFeedSiteIcon.current
    val cover = it.cover
    FeedMenuBox(marks, it) { menu ->
        Column(Modifier.fillMaxWidth().pressable(onOpen, menu).padding(horizontal = 16.dp, vertical = 14.dp).alpha(if (dead) DIM_ALPHA else 1f)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        it.site?.let { s -> siteIcon(s, 16.dp, true); Spacer(Modifier.width(6.dp)) }
                        KText(listOfNotNull(it.site ?: it.source, feedCardTime(it.time), if (dead) STATUS_LABEL[ST_DEAD] else null).joinToString(SEP), c.textSecondary, 12, maxLines = 1)
                    }
                    Paragraph(it.title, c.text, 16, maxLines = 2, modifier = Modifier.padding(top = 6.dp))
                    KeyLine(it)
                }
                if (cover != null) Box(Modifier.width(THUMB_W).height(THUMB_H).clip(THUMB)) { KitCoverImage(cover.url, cover.alt) {} }
            }
            it.series?.takeIf(com.hengxin.aioa.proto.FeedDeep::drawable)?.let { s -> TrendStrip(s, it, onOpen) }
        }
    }
}

/** 判词大字带语气色, 后面接理由; 没判词时一行摘要。 */
@Composable
private fun KeyLine(it: FeedItem) {
    val c = Aioa.colors
    val vd = it.verdict
    if (vd != null) Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        val tone = toneOf(vd.tone).takeIf { t -> t != KitTone.Default } ?: KitTone.Primary
        KText(vd.text, tone.textColor(c.text), 13, weight = FontWeight.SemiBold, maxLines = 1)
        vd.note?.let { n -> KText("$SEP$n", c.textSecondary, 13, Modifier.weight(1f, fill = false), maxLines = 1) }
    }
    else it.summary?.let { s -> Paragraph(s, c.textSecondary, 14, maxLines = 2, modifier = Modifier.padding(top = 6.dp)) }
}

/** 走势条: 现价 + 比起点涨跌 + 跨度, 下面一条迷你走势 (按住读数, 点一下同点这行)。 */
@Composable
private fun TrendStrip(s: FeedSeries, it: FeedItem, onOpen: () -> Unit) {
    val c = Aioa.colors
    val st = remember(s) { FeedDeep.stats(s) }
    val stamps = remember(s) { FeedDeep.stamps(s) }
    Column(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            KText(FeedDeep.valueText(s, st.last), c.text, 15, weight = FontWeight.SemiBold)
            Spacer(Modifier.width(8.dp))
            KText(FeedDeep.pct(st.change), toneOf(FeedDeep.changeTone(st.change)).color(c.textSecondary), 12)
            Spacer(Modifier.weight(1f))
            feedTrendCaption(s)?.let { t -> KText(t, c.textSecondary, 12, maxLines = 1) }
        }
        MiniSpark(
            s.values.map { v -> v.toFloat() }, toneOf(FeedDeep.trendTone(s, it.verdict)).color(c.accent), Modifier.fillMaxWidth().padding(top = 4.dp), height = SPARK_H, plain = true,
            tip = { i -> FeedDeep.pointTip(s, i, stamps?.getOrNull(i)) }, onTap = onOpen, lowAt = st.minAt,
        )
    }
}
