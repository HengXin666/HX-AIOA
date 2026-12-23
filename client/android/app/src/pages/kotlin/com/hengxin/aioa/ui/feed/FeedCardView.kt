package com.hengxin.aioa.ui.feed

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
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
import com.hengxin.aioa.kit.HxMotion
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
// 右下链接最宽: 聊天气泡里的卡窄, 让位给站点与时间 (#727)
private val LINK_MAX = 120.dp
private val TAG = RoundedCornerShape(AioaShape.tag)

/** 一张卡在列表里的位置: fresh 标 "新", grouped 在组里 (关联胶囊不重复事名); 聊天推送卡用默认值。 */
data class FeedSlot(val fresh: Boolean = false, val grouped: Boolean = false)
val LocalFeedSlot = compositionLocalOf { FeedSlot() }
private const val NEW_ALPHA = 0.16f
private val MARK = RoundedCornerShape(4.dp)

/** 卡片标题前的 "新" (上次打开之后到的)。 */
@Composable
fun FeedNewMark(modifier: Modifier = Modifier) {
    val c = Aioa.colors
    KText(FEED_NEW, c.accent, 11, modifier.clip(MARK).background(c.accent.copy(alpha = NEW_ALPHA)).padding(horizontal = 4.dp), weight = FontWeight.Medium)
}

/** 卡片右下的链接: 第一个链接名, 多个时写明 "等 N 个链接" (点了都先出过渡层, 那里列全)。 */
fun linkChipText(links: List<Pair<String, String>>): String? = links.firstOrNull()?.let { (label, _) -> if (links.size > 1) "$label 等 ${links.size} 个链接" else label }

/**
 * 一条推送, 内容顺序同 Web FeedCard (#663): 标题 (收藏在右) → 判词与理由 → 类别 / 状态 / 标记 → 与你有关 → 金句 (带楼层) → 摘要 → 要做 → 迷你走势 → 站点与时间, 计数, 链接; 用过了的变淡。
 * 版式按 [FeedItem.shape] 分层 (#710, #663): 打断卡描边 + 顶上 "要你处理" + 要做是唯一的动作; 判断卡判词在标题下一行, 不挤窄标题;
 * 走势卡标题前走势标记, 迷你走势按住读数; 一眼卡行距紧凑; 反馈 (有用 / 噪音… / 收藏 / 用过了 / 标失效) 只在长按的同一份菜单里 (Web 是右键与悬停 ⋯, context-menu.md); 深读卡左侧色条 + 标题前书本, 右下 "读原文" 直接去原站 (不做二次总结, 依据在过渡层里); 热度 / 点赞是次要色。
 * 点卡片 [onOpen] (null), 点卡片上的链接 [onOpen] (那条链接); 深读卡的 "读原文" 走 [onSource] (App 直接开内置浏览器, 没给时同链接); [sparkPin] 固定迷你走势读第几个点 (截图用)。
 * [relPin] 是一开始就展开依据的条目 key (截图用); 首屏里的位置 (新, 组内) 由 [LocalFeedSlot] 给。
 * [readOnly] 是只读的示例 (接入页的模板示例产物, #705, 同 Web 不给 act): 同一张卡, 不给收藏与长按反馈菜单, 不写时间 (演示数据没有发布时刻)。
 */
@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun FeedCardBody(it: FeedItem, marks: FeedMarkStore, modifier: Modifier = Modifier, flat: Boolean = false, readOnly: Boolean = false, sparkPin: Int? = null, relPin: String? = null, onSource: ((Pair<String, String>) -> Unit)? = null, onOpen: (Pair<String, String>?) -> Unit) = Point(POINT_FEED_CARD) {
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
    val deep = shape == FeedDeep.SHAPE_DEEP
    val judged = it.verdict?.takeIf { shape == FeedDeep.SHAPE_VERDICT }
    // 深读卡的原站: 原帖链接, 没有就用第一条链接 (同 Web)
    val source = if (deep) it.url?.let { u -> it.title to u } ?: it.links.firstOrNull() else null
    val label = marks.facts(it.key).label
    val gap = feedShapeGap(shape)
    var relOpen by androidx.compose.runtime.saveable.rememberSaveable(it.key) { mutableStateOf(relPin == it.key) }
    // 首屏 (#732) 给的位置: 新到的标 "新", 组里的关联胶囊不重复事名
    val slot = LocalFeedSlot.current
    val body: @Composable ColumnScope.() -> Unit = {
        if (alert) FeedAlertHead(it.until, Modifier.padding(bottom = 6.dp))
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            if (slot.fresh) FeedNewMark(Modifier.padding(top = 2.dp, end = 6.dp))
            if (deep) FeedDeepMark(Modifier.padding(top = 2.dp, end = 6.dp))
            if (shape == FeedDeep.SHAPE_TREND) it.series?.let { s -> FeedTrendMark(s, it.verdict, Modifier.padding(top = 2.dp, end = 6.dp)) }
            FeedTitle(it.title, if (judged != null) CARD_TITLE_SP + 1 else CARD_TITLE_SP, dead, Modifier.weight(1f), maxLines = 3)
            // 收藏固定在标题行最右, 热区 36dp 溢出这一行并右移贴齐卡片边
            if (!readOnly) Box(Modifier.padding(start = 4.dp).offset(x = 8.dp).size(22.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.requiredSize(36.dp).clip(CircleShape).clickable { marks.toggle(MARK_STAR, it.key) }, contentAlignment = Alignment.Center) {
                    Icon("star", if (star) c.warning else c.textSecondary, 17.dp)
                }
            }
        }
        judged?.let { vd -> FeedVerdictLine(vd, Modifier.padding(top = gap + 2.dp)) }
        val tagged = it.kind != TAG_OTHER || st != null || (judged == null && it.verdict != null) || used || label != null
        if (tagged) FlowRow(Modifier.padding(top = gap), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (it.kind != TAG_OTHER) SoftTag(LocalFeedTags.current.labelOf(it.kind), if (readOnly) c.textSecondary else kindColor(it.kind))
            st?.let { s -> FeedStatusTag(s) }
            if (judged == null) it.verdict?.let { vd -> FeedVerdictTag(vd) }
            if (used) SoftTag("用过了", c.textSecondary)
            label?.let { l -> SoftTag(LABEL_TEXT.getValue(l), c.textSecondary) }
        }
        // 带 rel (#732) 时 "与你有关" 换成关联胶囊 (切点 ui.feed.rel), 点开就地展开依据
        val rel = it.rel
        if (rel != null) FeedRelBlock(rel, marks.relWrong(it.key), relOpen, { o -> relOpen = o }, Modifier.padding(top = gap), grouped = slot.grouped, onWrong = if (readOnly) null else ({ marks.toggleRel(it.key) }))
        else it.why?.let { w -> FeedWhy(w, Modifier.padding(top = gap)) }
        it.quote?.let { q -> FeedQuoteBlock(q, Modifier.padding(top = gap + 2.dp)) }
        it.summary?.let { s -> Paragraph(s, c.textSecondary, 13, maxLines = if (it.why != null || it.rel != null || it.quote != null || alert) 2 else 4, modifier = Modifier.padding(top = gap)) }
        it.todo?.let { s -> FeedTodo(s, alert, Modifier.liuliWash(TAG), Modifier.padding(top = gap + 2.dp)) }
        it.series?.let { s -> FeedSeriesMini(s, it.verdict, Modifier.padding(top = gap), pinned = sparkPin) { onOpen(null) } }
        // 底部: 站点, 时间, 计数 (拿不到的不画, 计数是次要色) 各是一段, 放不下整段换行, 不截半个时间 (#727); 右下: 深读卡的 "读原文" (去原站), 否则链接 (窄卡里最先让位)
        Row(Modifier.padding(top = gap + 2.dp).fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            FlowRow(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    it.site?.let { site -> siteIcon(site, 16.dp, true); Spacer(Modifier.width(5.dp)) }
                    KText(it.site ?: it.source, c.textSecondary, 12)
                }
                if (!readOnly) KText(feedCardTime(it.time), c.textSecondary, 12)
                FeedMetas(it, time = false, quiet = true, until = !alert)
            }
            val links = if (source != null && it.url == null) it.links.drop(1) else it.links
            if (source != null) FeedDeepOpen(Modifier.padding(start = 8.dp)) { onSource?.invoke(source) ?: onOpen(source) }
            else linkChipText(links)?.let { l -> LinkChip(l, Modifier.padding(start = 8.dp).widthIn(max = LINK_MAX)) { onOpen(links.first()) } }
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
    Column(Modifier.padding(top = 2.dp).animateContentSize(HxMotion.smooth())) {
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
