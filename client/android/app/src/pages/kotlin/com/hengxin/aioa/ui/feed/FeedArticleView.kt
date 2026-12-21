package com.hengxin.aioa.ui.feed

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.Hairline
import com.hengxin.aioa.kit.KitCoverImage
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.kit.Text as KText

// 文章形态安卓件 (#896, 同 Web ArticleList / ArticleView): 文章频道单列行 (切点 ui.feed.article.row) 与阅读页正文 (切点 ui.feed.reader)。
// 行: 作者行 (推送 Agent 头像与名字, 整理自 来源 · 时间), 两行标题, 三行摘要, 右侧封面小图, 底部一行 群里 N 条 / 收藏 / N 分钟读完; 条目之间只用分隔线, 不套卡片。
// 阅读页: 标题, 作者行, 封面, Markdown 正文, 文末收藏与打开原文; 接着读由 FeedReader 的上滑分页承担。
// pages 源集只依赖 kit 与 proto (桌面截图同一份编译), 正文画法经 LocalFeedArticleBody 由 App 给聊天同一份 MarkdownText, 截图默认纯段落。
const val POINT_FEED_ARTICLE_ROW = "ui.feed.article.row"
const val POINT_FEED_READER = "ui.feed.reader"
const val FEED_ARTICLE_CHANNEL = "文章"
private const val SEP = " · "
private val THUMB_W = 96.dp
private val THUMB_H = 72.dp

/** "N 分钟读完" (同 Web readText); 服务端没给分钟数就不写。 */
fun feedReadText(it: FeedItem): String? = it.readingMinutes?.let { n -> "$n 分钟读完" }

/** 文章卡角标文案 (同 Web): "文章 · N 分钟", 没分钟数只写文章。 */
fun feedArticleBadge(it: FeedItem): String = it.readingMinutes?.let { n -> "文章$SEP$n 分钟" } ?: FEED_ARTICLE_CHANNEL

/** 作者头像 (#896, 同 Web articleByline): App 给推送这条的那条消息的发送者头像 (SenderAvatar), 截图与没给时按来源名画 Agent 头像。 */
val LocalFeedAuthorFace = staticCompositionLocalOf<@Composable (it: FeedItem, size: Dp) -> Unit> {
    { it, size -> KitAvatar(it.source, size, Face.Agent(null)) }
}

/** 群里聊这篇的条数 (#896, 同 Web talkOf): App 按本群引用这篇的消息现算 (feedTalkCounts), 截图与没给时 0。 */
val LocalFeedTalkCount = staticCompositionLocalOf<(FeedItem) -> Int> { { 0 } }

private val AUTHOR_FACE = 20.dp

// 三图排法 (#896, 同 Web ArticleList media): 正文里有三张以上 https 图时标题摘要下方一排三图, 不再出右侧封面
private const val GRID_MIN = 3
private val GRID_H = 76.dp
private val IMG_RE = Regex("""!\[[^\]]*\]\(\s*<?(https:[^)\s>]+)""")

/** 正文里的 https 图片, 按出现顺序 (同 Web articleImages)。 */
fun feedArticleImages(md: String?): List<String> = md?.let { IMG_RE.findAll(it).map { m -> m.groupValues[1] }.toList() } ?: emptyList()

/** 文章行下方三图: 正文图够三张才给前三张, 否则空 (走右侧封面)。 */
fun feedArticleGrid(it: FeedItem): List<String> = feedArticleImages(it.bodyMd).let { imgs -> if (imgs.size >= GRID_MIN) imgs.take(GRID_MIN) else emptyList() }

/** "群里 N 条" (同 Web StatActions 的 群里 + 单位 条)。 */
fun feedTalkText(n: Int): String = "群里 $n 条"

/** 作者行副文: 整理自 来源 · 时间 (名字单独写在头像旁)。 */
fun feedArticleMeta(it: FeedItem): String =
    listOfNotNull("整理自 ${it.site ?: it.source}", feedCardTime(it.time)).joinToString(SEP)

private fun byline(it: FeedItem): String =
    listOfNotNull(it.site?.let { s -> "整理自 $s" } ?: it.source, feedCardTime(it.time)).joinToString(SEP)

/** 文章频道一条: 整行点开阅读页, 长按出反馈菜单 (同墙上卡)。 */
@Composable
fun FeedArticleRow(it: FeedItem, marks: FeedMarkStore, onTalk: () -> Unit = {}, onOpen: () -> Unit) = Point(POINT_FEED_ARTICLE_ROW) {
    val c = Aioa.colors
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val grid = androidx.compose.runtime.remember(it.bodyMd) { feedArticleGrid(it) }
    FeedMenuBox(marks, it) { menu ->
        Column(Modifier.fillMaxWidth().pressable(onOpen, menu).padding(horizontal = 16.dp, vertical = 14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LocalFeedAuthorFace.current(it, AUTHOR_FACE)
                KText(it.source, c.text, 12, weight = FontWeight.Medium, maxLines = 1)
                KText(feedArticleMeta(it), c.textSecondary, 12, Modifier.weight(1f, fill = false), maxLines = 1)
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    Paragraph(it.title, c.text, 17, maxLines = 2)
                    it.summary?.let { s -> Paragraph(s, c.textSecondary, 14, maxLines = 3, modifier = Modifier.padding(top = 6.dp)) }
                }
                if (grid.isEmpty()) it.cover?.let { cv ->
                    Box(Modifier.width(THUMB_W).height(THUMB_H)) { KitCoverImage(cv.url, cv.alt) {} }
                }
            }
            if (grid.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                grid.forEach { url -> Box(Modifier.weight(1f).height(GRID_H)) { KitCoverImage(url, null) {} } }
            }
            Row(Modifier.fillMaxWidth().padding(top = 10.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    KText(feedTalkText(LocalFeedTalkCount.current(it)), c.textSecondary, 12, Modifier.pressable(onTalk))
                    KText(if (marks.has(MARK_STAR, it.key)) "已收藏" else "收藏", c.textSecondary, 12, Modifier.pressable { marks.toggle(MARK_STAR, it.key) })
                }
                feedReadText(it)?.let { t -> KText(t, c.textSecondary, 12) }
            }
        }
    }
}

/** 阅读页正文: 进度线 / 目录 / 标题 / 作者行 / 封面 / Markdown (含 chart 图) / 文末动作 / 群里聊这条 (toTalk 时进来就滚到这一段)。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FeedArticleBody(it: FeedItem, marks: FeedMarkStore, actions: FeedPeekActions, modifier: Modifier = Modifier, toTalk: Boolean = false) = Point(POINT_FEED_READER) {
    val c = Aioa.colors
    val body = LocalFeedArticleBody.current
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val scroll = rememberScrollState()
    // 从文章行的 "群里 N 条" 点进来: 量到 群里聊这条 的位置后滚过去一次 (同 Web onTalk)
    var talkY by androidx.compose.runtime.remember(it.key) { androidx.compose.runtime.mutableIntStateOf(-1) }
    androidx.compose.runtime.LaunchedEffect(toTalk, talkY) { if (toTalk && talkY >= 0) scroll.animateScrollTo(talkY) }
    val (sections, tops) = rememberFeedToc(it.bodyMd)
    val heads = androidx.compose.runtime.remember(sections) { sections.mapNotNull { s -> s.heading } }
    Column(modifier.fillMaxSize()) {
        // 阅读进度 (#896 收尾, 同 Web ReadingProgress): 页头底边一条细线, 按滚动比例画
        Box(Modifier.fillMaxWidth().height(PROGRESS_H).background(c.surfaceAlt)) {
            Box(Modifier.fillMaxWidth(feedReadProgress(scroll.value, scroll.maxValue)).fillMaxHeight().background(c.accent))
        }
        // 目录 (#896): 只列 H2, 跟随高亮, 点击跳转; 没有 H2 不出
        FeedTocBar(heads, tops.value, scroll)
        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(horizontal = 20.dp, vertical = 16.dp)) {
            Paragraph(it.title, c.text, 24)
            KText(listOfNotNull(byline(it), feedReadText(it)).joinToString(SEP), c.textSecondary, 13, Modifier.padding(top = 10.dp))
            Hairline(Modifier.padding(vertical = 16.dp))
            it.cover?.let { cv ->
                Box(Modifier.fillMaxWidth().height(200.dp).padding(bottom = 16.dp)) { KitCoverImage(cv.url, cv.alt) {} }
            }
            FeedArticleSections(sections, tops, body)
            Hairline(Modifier.padding(vertical = 20.dp))
            // 文末 (#896 收尾, 同 Web): 赞同 = 反馈标记 有用 (只显示自己按没按), 少推这类 = 噪音; 与长按菜单同一份标记
            val label = marks.facts(it.key).label
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Chip(READ_UP, label == LABEL_USEFUL) { marks.toggleLabel(LABEL_USEFUL, it.key) }
                Chip(if (marks.has(MARK_STAR, it.key)) "已收藏" else "收藏", marks.has(MARK_STAR, it.key)) { marks.toggle(MARK_STAR, it.key) }
                it.url?.let { u -> Chip("打开原文", false) { actions.browse(u) } }
                Chip(READ_LESS, label == LABEL_NOISE) { marks.toggleLabel(LABEL_NOISE, it.key) }
                Chip("关闭", false) { actions.close() }
            }
            Hairline(Modifier.padding(vertical = 20.dp))
            FeedTalkSection(it, Modifier.onGloballyPositioned { lc -> talkY = lc.positionInParent().y.toInt() })
        }
    }
}

const val READ_UP = "赞同"
const val READ_LESS = "少推这类"
private val PROGRESS_H = 2.dp

/** 阅读进度 0..1: 滚不动 (正文一屏放得下) 算读完。 */
fun feedReadProgress(value: Int, max: Int): Float = if (max <= 0) 1f else (value.toFloat() / max).coerceIn(0f, 1f)
