package com.hengxin.aioa.ui.feed

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.liuliWash
import com.hengxin.aioa.proto.FeedDeep
import com.hengxin.aioa.kit.Text as KText

// 信息流卡片与聊天里的推送卡 (#666 起放 pages): 卡片是具名切点 ui.feed.card, 推送卡是 ui.feed.bubble; 点卡片的去向交给调用方 (App 出过渡层 FeedPeek)
const val POINT_FEED_CARD = "ui.feed.card"
const val POINT_FEED_BUBBLE = "ui.feed.bubble"
private const val USED_ALPHA = 0.55f
private const val COLLAPSED = 3
private val TAG = RoundedCornerShape(AioaShape.tag)

/** 卡片右下的链接: 第一个链接名, 多个时写明 "等 N 个链接" (点了都先出过渡层, 那里列全)。 */
fun linkChipText(links: List<Pair<String, String>>): String? = links.firstOrNull()?.let { (label, _) -> if (links.size > 1) "$label 等 ${links.size} 个链接" else label }

/**
 * 一条推送: 站点, 类别, 状态, 判词 (与 Web 同序: 类别 → 状态 → 判词), 收藏, 标题, 与你有关, 金句, 摘要, 要做什么, 迷你走势, 热度 / 截止 / 链接; 用过了的变淡。
 * 版式按 [FeedItem.shape] 分层 (#710, #663, 同 Web FeedCard): 打断卡描边 + 顶上 "要你处理" + 要做是唯一的动作; 判断卡判词大字在标题左边, 理由露出;
 * 走势卡的迷你走势按住读数; 深读卡底部 "深读 · N 段依据"; 一眼卡只有 标题 → 与你有关 → 金句 → 来源, 热度 / 点赞是次要色。
 * 点卡片 [onOpen] (null), 点卡片上的链接 [onOpen] (那条链接); App 先出过渡层, 不直接进浏览器。[sparkPin] 固定迷你走势读第几个点 (截图用)。
 * [readOnly] 是只读的示例 (接入页的模板示例产物, #705, 同 Web 不给 act): 同一张卡, 不给收藏与长按反馈菜单, 不写时间 (演示数据没有发布时刻), 来源与类别标签照 Web 排。
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun FeedCardBody(it: FeedItem, marks: FeedMarkStore, modifier: Modifier = Modifier, flat: Boolean = false, readOnly: Boolean = false, sparkPin: Int? = null, onOpen: (Pair<String, String>?) -> Unit) = Point(POINT_FEED_CARD) {
    val c = Aioa.colors
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val used = marks.has(MARK_USED, it.key)
    val star = marks.has(MARK_STAR, it.key)
    val st = marks.status(it)
    val dead = st == ST_DEAD
    val fade = if (used || dead) USED_ALPHA else 1f
    val siteIcon = LocalFeedSiteIcon.current
    val shape = it.shape
    val alert = shape == FeedDeep.SHAPE_ALERT
    val judged = it.verdict?.takeIf { shape == FeedDeep.SHAPE_VERDICT }
    val body: @Composable ColumnScope.() -> Unit = {
        if (alert) FeedAlertHead(it.until, Modifier.padding(bottom = 6.dp))
        // 左边站点和标签占满剩余宽度, 收藏固定在最右; 行高不变, 热区 36dp 溢出这一行并右移贴齐卡片边
        Row(Modifier.fillMaxWidth().height(22.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                val site = it.site
                // 只读示例与 Web 同排法: 来源在卡底, 类别是中性标签
                if (!readOnly) {
                    if (site != null) siteIcon(site, 22.dp, true)
                    KText(site ?: it.source, c.textSecondary, 12, Modifier.weight(1f, fill = false))
                }
                if (it.kind != TAG_OTHER) SoftTag(LocalFeedTags.current.labelOf(it.kind), if (readOnly) c.textSecondary else kindColor(it.kind))
                st?.let { s -> FeedStatusTag(s) }
                if (judged == null) it.verdict?.let { vd -> FeedVerdictTag(vd) }
                if (used) SoftTag("用过了", c.textSecondary)
                marks.facts(it.key).label?.let { l -> SoftTag(LABEL_TEXT.getValue(l), c.textSecondary) }
            }
            if (!readOnly) Box(Modifier.padding(start = 4.dp).offset(x = 8.dp).requiredSize(36.dp).clip(CircleShape).clickable { marks.toggle(MARK_STAR, it.key) }, contentAlignment = Alignment.Center) {
                Icon("star", if (star) c.warning else c.textSecondary, 17.dp)
            }
        }
        if (judged != null) {
            Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.Top) {
                FeedVerdictMark(judged)
                Spacer(Modifier.width(8.dp))
                FeedTitle(it.title, CARD_TITLE_SP + 1, dead, Modifier.weight(1f).padding(top = 1.dp), maxLines = 3)
            }
            FeedVerdictNote(judged, Modifier.padding(top = 6.dp))
        } else FeedTitle(it.title, CARD_TITLE_SP, dead, Modifier.padding(top = 6.dp), maxLines = 3)
        it.why?.let { w -> FeedWhy(w, Modifier.padding(top = 6.dp)) }
        it.quote?.let { q -> FeedQuoteBlock(q, Modifier.padding(top = 8.dp)) }
        it.summary?.let { s -> Paragraph(s, c.textSecondary, 13, maxLines = if (it.why != null || it.quote != null || alert) 2 else 4, modifier = Modifier.padding(top = 6.dp)) }
        it.todo?.let { s -> FeedTodo(s, alert, Modifier.liuliWash(TAG), Modifier.padding(top = 8.dp)) }
        it.series?.let { s -> FeedSeriesMini(s, it.verdict, Modifier.padding(top = 8.dp), pinned = sparkPin) { onOpen(null) } }
        // 左下: 时间和计数 (拿不到的不画, 计数是次要色); 右下: 深读卡的 "深读 · N 段依据", 否则链接; 点了都先出过渡层
        Row(Modifier.padding(top = 8.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (readOnly) KText(it.site ?: it.source, c.textSecondary, 12)
                FeedMetas(it, time = !readOnly, quiet = true, until = !alert)
            }
            if (shape == FeedDeep.SHAPE_DEEP && !readOnly) FeedDeepChip(it.detail, Modifier.padding(start = 8.dp)) { onOpen(null) }
            else linkChipText(it.links)?.let { label -> LinkChip(label, Modifier.padding(start = 8.dp).widthIn(max = 160.dp)) { onOpen(it.links.first()) } }
        }
    }
    // 长按出反馈菜单 (#678); 打断卡加语气色描边
    val framed = modifier.feedShapeFrame(shape)
    if (readOnly) Card(framed, onClick = { onOpen(null) }, content = body)
    else FeedMenuBox(marks, it) { open ->
        if (flat) Column(framed.combinedClickable(onLongClick = open) { onOpen(null) }.padding(12.dp).alpha(fade), content = body)
        else Card(framed.alpha(fade), onClick = { onOpen(null) }, onLongClick = open, content = body)
    }
}

/** 聊天里的推送卡: 头部 "来源 · N 条" 和类别计数, 先露 3 条, 其余点开; 每条由 [card] 画 (App 给带过渡层的卡片)。 */
@Composable
fun FeedBubbleBody(items: List<FeedItem>, footer: @Composable () -> Unit, card: @Composable (FeedItem) -> Unit) = Point(POINT_FEED_BUBBLE) {
    val c = Aioa.colors
    var all by remember { mutableStateOf(false) }
    if (items.isEmpty()) return@Point
    Column(Modifier.padding(top = 2.dp).animateContentSize()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            KText("${items.first().source} · ${items.size} 条", c.text, 14, weight = FontWeight.SemiBold)
            val tags = LocalFeedTags.current
            items.groupingBy { it.kind }.eachCount().filterKeys { it != TAG_OTHER }.forEach { (k, n) -> SoftTag("${tags.labelOf(k)} $n", kindColor(k)) }
        }
        Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            (if (all) items else items.take(COLLAPSED)).forEach { card(it) }
        }
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (items.size > COLLAPSED) {
                Row(Modifier.clip(TAG).clickable { all = !all }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Paragraph(if (all) "收起" else "展开其余 ${items.size - COLLAPSED} 条", c.accent, 13)
                    Icon(if (all) "chevron-up" else "chevron-down", c.accent, 15.dp)
                }
            }
            Spacer(Modifier.weight(1f))
            footer()
        }
    }
}
