package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items as lazyItems
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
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
import com.hengxin.aioa.kit.Hairline
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.kit.TabItem
import com.hengxin.aioa.kit.Tabs
import com.hengxin.aioa.kit.Text as KText

// 信息流 (#853 重做, 原 #874 两列封面墙): 一行频道 (推荐 + 本群标签, 文章, 右边 收藏 / 看过), 下面单列对齐的行, 行间分隔线;
// 短讯一行是 FeedRow (FeedRowView.kt), 文章一行是 FeedArticleRow; 反馈在长按的同一份菜单里。
// 排序 (切点 ui.feed.rank 的 core:): 推送新到旧 (feedItems 已是, 版本更新与重复已去掉), 标了噪音的不上墙, 失效的淡显。
// 点一行进阅读页 FeedReader (FeedReaderView.kt, 切点 ui.feed.expand): 从左侧滑入, 左滑下一条, 右滑收回
const val POINT_FEED_EXPAND = "ui.feed.expand"
const val FEED_RECOMMEND = "推荐"
const val FEED_TO_CHAT = "聊天"
const val FEED_TO_FEED = "信息流"
private const val PAD = 12
private const val ASPECT_MIN = 3f / 4f
private const val ASPECT_MAX = 16f / 9f
private const val ASPECT_IMAGE = 4f / 3f
private const val SEP = " · "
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

/**
 * 信息流页 (App FeedView 与截图同一份): 频道行 + 单列对齐的行; [open] 是打开的那条 (App 的返回键清掉它)。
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
    list: LazyListState = rememberLazyListState(),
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
    LaunchedEffect(list, shown.size, channel, pick) {
        if (pick != null || channel == FEED_ARTICLE_CHANNEL || shown.isEmpty()) return@LaunchedEffect
        androidx.compose.runtime.snapshotFlow { list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1 }
            .collect { last -> if (last >= shown.size - 1) onRefill() }
    }
    // 阅读页打开时换掉列表 (不叠在上面: 琉璃主题的页面底是透明的, 叠着会透出列表); 列表的滚动位置在 list 里, 回来还在原处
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
            else LazyColumn(Modifier.fillMaxSize(), list) {
                lazyItems(shown, key = { it.key }) { e ->
                    if (e.isArticle) FeedArticleRow(e, marks, onTalk = { talkKey = e.key; onOpen(e.key) }) { talkKey = null; onOpen(e.key) }
                    else FeedRow(e, marks) { talkKey = null; onOpen(e.key) }
                    Hairline(Modifier.padding(horizontal = 16.dp))
                }
            }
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
