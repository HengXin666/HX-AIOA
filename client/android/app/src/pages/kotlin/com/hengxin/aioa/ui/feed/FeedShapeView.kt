package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.AppleType
import com.hengxin.aioa.kit.LocalFonts
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Liuli
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.color
import com.hengxin.aioa.kit.textColor
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.proto.FeedQuote
import com.hengxin.aioa.proto.FeedSeries
import com.hengxin.aioa.proto.FeedVerdict

// 卡片按注意力分层的小件 (#710, #663, 同 Web FeedShape.tsx): 与你有关, 金句, 判词大字, 打断卡的头与描边, 深读的依据数;
// 样子由 FeedItem.shape (协议 feedShape 的移植) 决定, 两端同一张表
private const val ALERT_EDGE_ALPHA = 0.75f
private const val VERDICT_TINT = 0.14f
private const val ALERT_TINT = 0.12f
private const val QUOTE_BAR_ALPHA = 0.5f
private val DEEP_BAR = 3.dp
private val TAG = RoundedCornerShape(AioaShape.tag)
const val WHY_LABEL = "与你有关"

/** 外框: 打断卡语气色描边, 圆角同 Card (琉璃里是小圆角); 深读卡左侧色条 (与一眼卡在外形上拉开, 同 Web shapeFrame); 别的样子不加。 */
@Composable
fun Modifier.feedShapeFrame(shape: String): Modifier {
    val r = if (LocalLiuli.current) Liuli.radiusSm else Aioa.metrics.radius
    return when (shape) {
        FeedDeep.SHAPE_ALERT -> border(1.5.dp, Aioa.colors.warning.copy(alpha = ALERT_EDGE_ALPHA), RoundedCornerShape(r))
        FeedDeep.SHAPE_DEEP -> {
            val bar = Aioa.colors.accent
            clip(RoundedCornerShape(r)).drawWithContent { drawContent(); drawRect(bar, size = Size(DEEP_BAR.toPx(), size.height)) }
        }
        else -> this
    }
}

/** 打断卡顶上一行: 铃铛 + "要你处理", 截止写在后面。 */
@Composable
fun FeedAlertHead(until: String?, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon("bell-ring", c.warningText, 14.dp)
        Spacer(Modifier.width(5.dp))
        KText(FeedDeep.SHAPE_LABEL.getValue(FeedDeep.SHAPE_ALERT), c.warningText, 12, weight = FontWeight.SemiBold)
        until?.let { u -> KText(" · 截止 $u", c.textSecondary, 12) }
    }
}

/** 判断卡标题下一行: 判词大字 (语气色淡底) + 理由, 标题占满整行不被挤窄 (同 Web VerdictLine)。 */
@Composable
fun FeedVerdictLine(v: FeedVerdict, modifier: Modifier = Modifier) {
    val tone = KitTone.entries.firstOrNull { it.key == v.tone }?.takeIf { it != KitTone.Default } ?: KitTone.Muted
    val col = tone.color(Aioa.colors.text)
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        KText(v.text, if (tone == KitTone.Muted) Aioa.colors.text else tone.textColor(Aioa.colors.text), 16, Modifier.clip(TAG).background(col.copy(alpha = VERDICT_TINT)).padding(horizontal = 8.dp, vertical = 4.dp), weight = FontWeight.SemiBold)
        v.note?.let {
            Spacer(Modifier.width(8.dp))
            Paragraph(it, Aioa.colors.text, 13, maxLines = 2, modifier = Modifier.weight(1f).padding(top = 2.dp))
        }
    }
}

/** 卡片内的行距按层: 一眼卡紧凑, 打断与深读宽松些 (同 Web ShapeGap)。 */
fun feedShapeGap(shape: String): Dp = when (shape) {
    FeedDeep.SHAPE_BRIEF -> 4.dp
    FeedDeep.SHAPE_ALERT, FeedDeep.SHAPE_DEEP -> 8.dp
    else -> 6.dp
}

/** 走势卡标题前的走势标记 (同 Web TrendMark): 颜色按协议 feedTrendTone, 近段回落绿, 否则跟判词语气 (持仓上涨配 "持有" 不是警示色), 没有判词是次要色。 */
@Composable
fun FeedTrendMark(s: FeedSeries, verdict: FeedVerdict?, modifier: Modifier = Modifier) {
    val tone = KitTone.entries.firstOrNull { it.key == FeedDeep.trendTone(s, verdict) } ?: KitTone.Muted
    Icon("activity", tone.textColor(Aioa.colors.textSecondary), 15.dp, modifier)
}

/** 深读卡标题前的书本 (同 Web DeepMark)。 */
@Composable
fun FeedDeepMark(modifier: Modifier = Modifier) = Icon("book-open", Aioa.colors.accent, 15.dp, modifier)

/** 与你有关: 标题下第一句 (#663 卡片顺序 标题 → 与你有关 → 金句 → 来源)。 */
@Composable
fun FeedWhy(text: String, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth()) {
        Icon("target", c.accent, 14.dp, Modifier.padding(top = 3.dp))
        Spacer(Modifier.width(6.dp))
        // "与你有关" 次要色, 后面的话正文色 (同 Web FeedWhy); 字体与行高同 kit Paragraph
        androidx.compose.foundation.text.BasicText(
            androidx.compose.ui.text.buildAnnotatedString {
                withStyle(androidx.compose.ui.text.SpanStyle(color = c.textSecondary)) { append("$WHY_LABEL ") }
                append(text)
            },
            style = androidx.compose.ui.text.TextStyle(color = c.text, fontSize = 13.sp, fontFamily = LocalFonts.current.of(13), letterSpacing = AppleType.tracking(13).em, lineHeight = 19.sp),
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            maxLines = 3,
        )
    }
}

/** 金句: 左侧竖条的引用块, 出处 (楼层) 写在下面。 */
@Composable
fun FeedQuoteBlock(q: FeedQuote, modifier: Modifier = Modifier, sizeSp: Int = 13) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Box(Modifier.width(2.dp).fillMaxHeight().background(c.textSecondary.copy(alpha = QUOTE_BAR_ALPHA)))
        Spacer(Modifier.width(9.dp))
        Icon("quote", c.textSecondary, 13.dp, Modifier.padding(top = 3.dp))
        Spacer(Modifier.width(6.dp))
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Paragraph(q.text, c.text, sizeSp, maxLines = 4)
            q.where?.let { w -> KText(w, c.textSecondary, 12) }
        }
    }
}

/** 要做: 打断卡里是唯一的动作, 语气色淡底加粗; 别的卡照旧中性底。 */
@Composable
fun FeedTodo(text: String, alert: Boolean, wash: Modifier, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val box = if (alert) modifier.fillMaxWidth().clip(TAG).background(c.warning.copy(alpha = ALERT_TINT)) else modifier.fillMaxWidth().then(wash)
    Row(box.padding(horizontal = 10.dp, vertical = 7.dp)) {
        Icon("list-checks", if (alert) c.warning else c.accent, 15.dp, Modifier.padding(top = 1.dp))
        Spacer(Modifier.width(6.dp))
        if (alert) KText(text, c.text, 14, weight = FontWeight.SemiBold, maxLines = 3) else Paragraph(text, c.text, 13)
    }
}

/** 深读卡右下: "读原文" 直接去原站 (#663, 同 Web), 依据在过渡层里。 */
@Composable
fun FeedDeepOpen(modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = Aioa.colors
    Row(modifier.clip(TAG).clickable(onClick = onClick).padding(vertical = 1.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon("external-link", c.accent, 13.dp)
        Spacer(Modifier.width(4.dp))
        KText(FeedDeep.DEEP_OPEN, c.accent, 12, weight = FontWeight.Medium)
    }
}
