package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridState
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items as lazyItems
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitCoverCard
import com.hengxin.aioa.kit.Hairline
import com.hengxin.aioa.kit.KitCoverImage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitTextCover
import com.hengxin.aioa.kit.KitTrendCover
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.Text as KText
import com.hengxin.aioa.proto.FeedDeep

// 信息流封面墙 (#874, 同 Web FeedView.tsx / FeedCard.tsx): 一行频道 (推荐 + 本群标签, 右边 收藏 / 看过), 下面两列交错的封面墙;
// 每张卡 = 封面 + 两行标题 + "来源 · 时间 · 一个数字" (切点 ui.feed.card), 不放标签, 徽章, 判词, 关联, 按钮; 反馈在长按的同一份菜单里。
// 墙上的排序 (切点 ui.feed.rank 的 core:): 推送新到旧 (feedItems 已是), 标了噪音的不上墙, 失效的淡显。
// 点卡进整页详情 FeedReader (切点 ui.feed.expand): 一层看全, 上滑下一条
const val POINT_FEED_EXPAND = "ui.feed.expand"
const val FEED_RECOMMEND = "推荐"
const val FEED_TO_CHAT = "聊天"
const val FEED_TO_FEED = "信息流"
private const val PAD = 12
private const val GAP = 10
private const val COLUMNS = 2
private const val ASPECT_MIN = 3f / 4f
private const val ASPECT_MAX = 16f / 9f
private const val ASPECT_IMAGE = 4f / 3f
private const val SEP = " · "
private val COVER_MAX_H = 280.dp
private val MODES = listOf(TabItem(FEED_TO_FEED, FEED_TO_FEED), TabItem(FEED_TO_CHAT, FEED_TO_CHAT))

/** 频道行右边的两个筛选 (同 Web FEED_PICKS): 收藏的, 点开看过的。 */
enum class FeedPick(val label: String) { FAV("收藏"), SEEN("看过") }

/** 封面画哪种 (同 Web feedCoverKind): 图 > 走势 > 大字; 图取不到时由 KitCoverImage 退回大字。 */
enum class FeedCoverKind { IMAGE, TREND, TEXT }

fun feedCoverKind(it: FeedItem): FeedCoverKind = when {
    it.cover != null -> FeedCoverKind.IMAGE
    it.series != null -> FeedCoverKind.TREND
    else -> FeedCoverKind.TEXT
}

/** 图片封面的宽高比: 推送方给了宽高就照它 (夹在 3:4 到 16:9), 否则 4:3。 */
fun feedCoverAspect(c: FeedCover): Float {
    val w = c.w
    val h = c.h
    return if (w != null && h != null) (w.toFloat() / h).coerceIn(ASPECT_MIN, ASPECT_MAX) else ASPECT_IMAGE
}

/** 元信息只留一个数字 (同 Web feedStat): 热度 > 点赞 > 评论, 都没有就不写。 */
fun feedStat(it: FeedItem): String? =
    it.heat?.let { n -> "${countText(n)} 热度" } ?: it.likes?.let { n -> "${countText(n)} 赞" } ?: it.replies?.let { n -> "${countText(n)} 评论" }

fun feedWallMeta(it: FeedItem): List<String> =
    listOfNotNull(if (it.isArticle) feedArticleBadge(it) else null, it.site ?: it.source, feedCardTime(it.time), feedStat(it))

/** 墙上这一屏的条目 (同 Web FeedView 的 shown): 收藏 / 看过按本人信号; 否则去掉噪音, 按频道 (null 是推荐, 即全部)。 */
fun feedWallShown(all: List<FeedItem>, marks: FeedMarkStore, channel: String?, pick: FeedPick?): List<FeedItem> = all.filter {
    val f = marks.facts(it.key)
    when (pick) {
        FeedPick.FAV -> f.state == MARK_STAR
        FeedPick.SEEN -> f.openedAt != null
        null -> f.label != LABEL_NOISE && (channel == null || (if (channel == FEED_ARTICLE_CHANNEL) it.isArticle else it.kind == channel))
    }
}

/** 走势封面的大字与说明 (同 Web FeedCover): 现值, "标签 · 站点"。 */
@Composable
private fun TrendFace(it: FeedItem) {
    val s = it.series ?: return
    KitTrendCover(FeedDeep.valueText(s, FeedDeep.stats(s).last), s.values.map { v -> v.toFloat() }, caption = listOfNotNull(s.label, it.site).joinToString(SEP).ifEmpty { null })
}

/** 墙上一张卡: 整卡点开详情, 长按出反馈菜单 (FeedMenuBox, 同卡片的那一份)。 */
@Composable
fun FeedWallCard(it: FeedItem, marks: FeedMarkStore, onOpen: () -> Unit) = Point(POINT_FEED_CARD) {
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val kind = feedCoverKind(it)
    val cover = it.cover
    val dim = marks.status(it) == ST_DEAD
    FeedMenuBox(marks, it) { menu ->
        KitCoverCard(
            it.title, meta = feedWallMeta(it), aspect = if (kind == FeedCoverKind.IMAGE && cover != null) feedCoverAspect(cover) else null,
            dim = dim, onClick = onOpen, onLongClick = menu,
        ) {
            when {
                kind == FeedCoverKind.IMAGE && cover != null -> KitCoverImage(cover.url, cover.alt) { KitTextCover(it.title, caption = it.site ?: it.source, aspect = null) }
                kind == FeedCoverKind.TREND -> TrendFace(it)
                // 大字封面写摘要, 不与下面的标题重复同一句 (#887 盲审次要意见); 没有摘要才用标题
                else -> KitTextCover(it.summary ?: it.title, caption = it.site ?: it.source)
            }
        }
    }
}

/**
 * 信息流页 (App FeedView 与截图同一份): 频道行 + 两列封面墙; [open] 是打开的那条 (App 的返回键清掉它)。
 * 打开一条时整页换成详情 FeedReader; [actions] 给详情: 打开链接, 复制, 关闭; [initChannel] / [initPick] 只给截图预设。
 */
@Composable
fun FeedWall(
    all: List<FeedItem>,
    marks: FeedMarkStore,
    open: String?,
    onOpen: (String?) -> Unit,
    actions: FeedPeekActions,
    modifier: Modifier = Modifier,
    initChannel: String? = null,
    initPick: FeedPick? = null,
    onRefill: () -> Unit = {},
    grid: LazyStaggeredGridState = rememberLazyStaggeredGridState(),
) {
    val c = Aioa.colors
    var channel by rememberSaveable { mutableStateOf(initChannel) }
    var pick by rememberSaveable { mutableStateOf(initPick) }
    val tags = LocalFeedTags.current
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    // 频道顺序跟本群标签表, 表外的排最后 (同 Web idx)
    val kinds = all.map { it.kind }.distinct().sortedBy { k -> tags.indexOfFirst { it.id == k }.let { i -> if (i < 0) tags.size else i } }
    val shown = feedWallShown(all, marks, channel, pick)
    val at = open?.let { k -> shown.indexOfFirst { it.key == k } } ?: -1
    // 文章行点 "群里 N 条" 进来的那篇: 阅读页直接滚到 群里聊这条 (#896)
    var talkKey by rememberSaveable { mutableStateOf<String?>(null) }
    // 刷到底补货 (#896): 推荐 / 标签频道滑到墙底发一次, 文章频道与筛选不催; 本机限频在调用方
    LaunchedEffect(grid, shown.size, channel, pick) {
        if (pick != null || channel == FEED_ARTICLE_CHANNEL || shown.isEmpty()) return@LaunchedEffect
        androidx.compose.runtime.snapshotFlow { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1 }
            .collect { last -> if (last >= shown.size - 1) onRefill() }
    }
    // 详情打开时换掉墙 (不叠在上面: 琉璃主题的页面底是透明的, 叠着会透出墙); 墙的滚动位置在 grid 里, 回来还在原处
    // 短讯详情里的 "长文: 标题" (#896 more): 切到文章频道打开那篇 (shown 按频道过滤, 不切就找不到)
    if (at >= 0) return FeedReader(shown, at, marks, actions, { k -> if (k != talkKey) talkKey = null; onOpen(k) }, modifier, talkKey = talkKey, longOf = { e -> feedLongOf(e, all) }, onLong = { a -> channel = FEED_ARTICLE_CHANNEL; pick = null; onOpen(a.key) })
    Box(modifier.background(c.page)) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                KitChips(kinds, { pick == null && channel == it }, { tags.labelOf(it) }, { k -> channel = k; pick = null }, Modifier.weight(1f), all = FEED_RECOMMEND, allOn = pick == null && channel == null, onAll = { channel = null; pick = null })
                Chip(FEED_ARTICLE_CHANNEL, pick == null && channel == FEED_ARTICLE_CHANNEL) { channel = FEED_ARTICLE_CHANNEL; pick = null }
                FeedPick.entries.forEach { p -> Chip(p.label, pick == p) { pick = if (pick == p) null else p; channel = null } }
            }
            if (shown.isEmpty()) KitQuiet(
                when (pick) { FeedPick.FAV -> "还没有收藏, 长按一条或点开后收藏"; FeedPick.SEEN -> "还没有看过的"; null -> "这里还没有内容" },
                Modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 24.dp),
            )
            else if (channel == FEED_ARTICLE_CHANNEL && pick == null) LazyColumn(Modifier.fillMaxSize(), rememberLazyListState()) {
                lazyItems(shown, key = { it.key }) { e ->
                    FeedArticleRow(e, marks, onTalk = { talkKey = e.key; onOpen(e.key) }) { talkKey = null; onOpen(e.key) }
                    Hairline(Modifier.padding(horizontal = 16.dp))
                }
            }
            else LazyVerticalStaggeredGrid(
                StaggeredGridCells.Fixed(COLUMNS), Modifier.fillMaxSize(), grid,
                contentPadding = PaddingValues(start = PAD.dp, end = PAD.dp, top = 4.dp, bottom = 16.dp),
                verticalItemSpacing = GAP.dp, horizontalArrangement = Arrangement.spacedBy(GAP.dp),
            ) {
                items(shown, key = { it.key }) { e -> FeedWallCard(e, marks) { onOpen(e.key) } }
            }
        }
    }
}

/**
 * 整页详情 (切点 ui.feed.expand 的安卓 core:, 同 Web FeedDetail): 一页一条, 上下滑换上下条; 顶上封面大图 (有才画),
 * 下面是过渡层同一份正文 FeedPeekBody: 标题, 与你有关, 金句, 全文, 要做, 走势大图与依据, 链接, 收藏 / 用过了 / 标失效 / 打开链接, 没有任何折叠;
 * 底部一行写下一条是什么。停下来的那条记 "打开过"; [onGo] 换条时给新 key, 关闭给 null。
 */
@Composable
fun FeedReader(list: List<FeedItem>, start: Int, marks: FeedMarkStore, actions: FeedPeekActions, onGo: (String?) -> Unit, modifier: Modifier = Modifier, longOf: (FeedItem) -> FeedItem? = { null }, onLong: (FeedItem) -> Unit = {}, talkKey: String? = null) = Point(POINT_FEED_EXPAND) {
    val c = Aioa.colors
    val pager = rememberPagerState(start) { list.size }
    val settled = list.getOrNull(pager.settledPage)
    LaunchedEffect(settled?.key) { settled?.let { marks.opened(it.key); onGo(it.key) } }
    val close = FeedPeekActions(actions.browse, actions.copy) { onGo(null) }
    VerticalPager(pager, modifier.background(c.page), key = { list[it].key }) { i ->
        val it = list[i]
        val next = list.getOrNull(i + 1)
        Column(Modifier.fillMaxSize().padding(top = 8.dp)) {
            if (it.isArticle) FeedArticleBody(it, marks, close, Modifier.weight(1f), toTalk = it.key == talkKey)
            else {
                it.cover?.let { cv ->
                    Box(Modifier.padding(horizontal = PAD.dp).fillMaxWidth().heightIn(max = COVER_MAX_H).background(c.surfaceAlt)) {
                        KitCoverImage(cv.url, cv.alt) {}
                    }
                }
                FeedPeekBody(it, marks, null, close, Modifier.weight(1f).padding(top = 8.dp), long = longOf(it), onLong = onLong)
            }
            KText(next?.let { n -> "下一条: ${n.title} · 上滑" } ?: "已经是最后一条", c.textSecondary, 12, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp))
        }
    }
}

/** 信息流群页头下的分段 (同 Web 页头 信息流 | 聊天): 同一个群换看法。 */
@Composable
fun FeedModeTabs(chat: Boolean, modifier: Modifier = Modifier, onChat: (Boolean) -> Unit) =
    Tabs(MODES, if (chat) FEED_TO_CHAT else FEED_TO_FEED, { onChat(it == FEED_TO_CHAT) }, modifier.fillMaxWidth().padding(horizontal = PAD.dp, vertical = 6.dp))

/** 输入框上方一行群里最新一句 (同 Web): "谁: 说了什么", 点了切到聊天。 */
@Composable
fun FeedLastTalk(who: String, text: String, onClick: () -> Unit) {
    val c = Aioa.colors
    KText("$who: $text", c.textSecondary, 12, Modifier.fillMaxWidth().pressable(onClick).padding(horizontal = 16.dp, vertical = 6.dp))
}
