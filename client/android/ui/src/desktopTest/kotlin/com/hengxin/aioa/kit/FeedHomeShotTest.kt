package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.feed.FEED_RECOMMEND
import com.hengxin.aioa.ui.feed.FeedCoverKind
import com.hengxin.aioa.ui.feed.FeedFacts
import com.hengxin.aioa.ui.feed.FeedItem
import com.hengxin.aioa.ui.feed.FeedLastTalk
import com.hengxin.aioa.ui.feed.FeedMarkStore
import com.hengxin.aioa.ui.feed.FeedModeTabs
import com.hengxin.aioa.ui.feed.FeedPeekActions
import com.hengxin.aioa.ui.feed.FeedPick
import com.hengxin.aioa.ui.feed.FEED_ARTICLE_CHANNEL
import com.hengxin.aioa.ui.feed.FeedCover
import com.hengxin.aioa.ui.feed.FeedWall
import com.hengxin.aioa.ui.feed.FORM_ARTICLE
import com.hengxin.aioa.ui.feed.LABEL_NOISE
import com.hengxin.aioa.ui.feed.LocalFeedTags
import com.hengxin.aioa.ui.feed.MARK_DEAD
import com.hengxin.aioa.ui.feed.MARK_STAR
import com.hengxin.aioa.ui.feed.feedCoverAspect
import com.hengxin.aioa.ui.feed.feedCoverKind
import com.hengxin.aioa.ui.feed.feedItemOf
import com.hengxin.aioa.ui.feed.feedWallMeta
import com.hengxin.aioa.ui.feed.feedWallShown
import com.hengxin.aioa.ui.feed.parseFeedTags
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONObject
import java.io.File
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.minutes

// 信息流封面墙 (#874, 同 Web FeedView 的 ?mock=feed) 的真件截图: 整页 FeedWall (频道行 + 两列封面墙) 上面是页头分段, 下面是群最新一句与输入框
// (App 里是 ChatRoom 的 banner 与输入栏, 这里用同一份 FeedModeTabs / FeedLastTalk 与 kit ChatComposer);
// 条目取协议样例 protocol/fixtures/feed/cards.json 的全部 8 条 (2 走势, 2 有封面图, 4 大字); 封面图不联网, 用 resources/feed 的 Glance README 缩小图;
// 412 x 915 dp 2 倍, 暗色铺内置壁纸, 亮色对照, 减弱动效。点卡进整页详情 FeedReader, 走势与全文一层看全, 底部写下一条
private const val W = 412
private const val PHONE_H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/feed"
private const val SETTLE_MS = 1600L
private const val OPEN_SETTLE_MS = 1200L
private val SHOT_TIMEOUT = 10.minutes
private const val WALL_DIM = 0.35f
private val FX = JSONObject(File("../../../protocol/fixtures/feed/cards.json").readText())
private val TAGS = parseFeedTags(FX.getJSONArray("tags"))
private val ITEMS: List<FeedItem> = (0 until FX.getJSONArray("feeds").length()).flatMap { f ->
    val o = FX.getJSONArray("feeds").getJSONObject(f)
    val a = o.getJSONArray("items")
    (0 until a.length()).mapNotNull { feedItemOf(a.getJSONObject(it), o.getString("source"), FX.getLong("base") - f * 3_600_000L, f.toLong()) }
}
private val GLANCE: ImageBitmap = org.jetbrains.skia.Image.makeFromEncoded(File("src/desktopTest/resources/feed/glance-readme.jpg").readBytes()).toComposeImageBitmap()
private val IMAGES = KitImageLoader { GLANCE }
private val NO_ACTIONS = FeedPeekActions(browse = {}, copy = {}, close = {})
private const val DDR5 = "price:ddr5-32g-6000"
private const val FLU = "care:flu-week50"
private const val CF = "care:cf-free-limit"
// 阅读页走势大图那一段 (412 宽, 价格条目): 竖向位置与横拖起止 (dp)
private const val CHART_Y_DP = 650f
private const val DRAG_FROM_DP = 120f
private const val DRAG_TO_DP = 300f
private const val DRAG_STEPS = 12
// 没被拖走时判词左缘在 60 dp 左右; 被阅读页的横滑拖走会到 200 dp 以外
private const val STILL_LEFT_DP = 120f

/** 信息流群的一屏: 页头分段, 墙, 最新一句, 输入框 (同 App GroupRoomPage 信息流看法)。 */
@Composable
private fun WallScene(marks: FeedMarkStore, initOpen: String? = null, initPick: FeedPick? = null, initChannel: String? = null, items: List<FeedItem> = ITEMS) {
    var open by remember { mutableStateOf(initOpen) }
    Column(Modifier.fillMaxSize()) {
        FeedModeTabs(false) {}
        FeedWall(items, marks, open, { open = it }, NO_ACTIONS, Modifier.weight(1f), initChannel = initChannel, initPick = initPick)
        FeedLastTalk("HX", "内存再等等, 双十二看看") {}
        ChatComposerPreview()
    }
}

/** 截图里的输入栏: 与 App 一样是 kit 的 ChatComposer (ChatRoom 底部), 不接发送。 */
@Composable
private fun ChatComposerPreview() {
    ChatComposer("", {}, {}, Modifier.fillMaxWidth())
}

@OptIn(ExperimentalTestApi::class)
class FeedHomeShotTest {
    private fun shot(name: String, h: Int = PHONE_H, dark: Boolean = true, test: DesktopComposeUiTest.() -> Unit = {}, body: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt(), EmptyCoroutineContext, EmptyCoroutineContext, SHOT_TIMEOUT) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
            setContent {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(SCALE), LocalFeedTags provides TAGS, LocalKitImages provides IMAGES) {
                    if (dark) {
                        AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                            WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                        }
                    } else {
                        AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            onRoot().captureRoboImage("$OUT/$name.png")
            KitToastState.current = null
        }

    // 墙: 流感那条标了噪音不上墙, CF 额度那条标了失效淡显, DDR5 收藏了 (墙上不出收藏标记)
    private fun marks() = MemMarks(FLU to FeedFacts(label = LABEL_NOISE), CF to FeedFacts(state = MARK_DEAD), DDR5 to FeedFacts(state = MARK_STAR))

    private fun wallChecks(t: DesktopComposeUiTest) = with(t) {
        onNodeWithText(FEED_RECOMMEND).assertExists()
        assertEquals(true, onAllNodesWithText("¥", substring = true).fetchSemanticsNodes().isNotEmpty(), "走势封面写现价")
        onNodeWithText("流感进入高发期", substring = true).assertDoesNotExist()
        onNodeWithText("内存再等等", substring = true).assertExists()
    }

    @Test fun 封面墙_暗色() = shot("feed-wall-dark", test = { wallChecks(this) }) { WallScene(marks()) }

    @Test fun 封面墙_亮色() = shot("feed-wall-light", dark = false) { WallScene(marks()) }

    @Test fun 收藏页_暗色() = shot("feed-wall-fav-dark", test = {
        onNodeWithText("DDR5", substring = true).assertExists()
        onNodeWithText("Glance", substring = true).assertDoesNotExist()
    }) { WallScene(marks(), initPick = FeedPick.FAV) }

    // 点走势卡进整页详情: 走势大图与依据一层看全, 底部写下一条
    @Test fun 详情走势_暗色() = shot("feed-detail-price-dark", test = {
        onNodeWithText("下一条", substring = true).assertExists()
        onNodeWithText("建议: 等").assertExists()
    }) { WallScene(marks(), initOpen = DDR5) }

    @Test fun 详情走势_亮色() = shot("feed-detail-price-light", dark = false) { WallScene(marks(), initOpen = DDR5) }

    // 点有封面图的卡: 顶上大图, 下面全文
    @Test fun 详情封面图_暗色() = shot("feed-detail-cover-dark", test = {
        onNodeWithText("Glance", substring = true).performClick()
        mainClock.advanceTimeBy(OPEN_SETTLE_MS)
        onNodeWithText("下一条", substring = true).assertExists()
    }) { WallScene(marks()) }

    // 文章频道与阅读页 (#896): 样例无文章条目, 这里构造两条 (带封面 / 无封面); 阅读页正文截图走默认纯段落 (App 注入 MarkdownText)
    private fun articles() = listOf(
        FeedItem(
            key = "article:glance", title = "Glance 2.0: 把信息流做成一面墙, 而不是一条时间线", url = "https://example.com/glance",
            site = "example.com", kind = "oss", status = null, summary = "封面墙为什么比时间线更适合扫读: 一屏看完今天推送的全部条目, 点开一条整页读, 上下滑换下一条, 刷到底自动补货。",
            todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = FX.getLong("base"), seq = 101,
            cover = FeedCover("https://example.com/cover.jpg", 1200, 800, "Glance 封面"),
            form = FORM_ARTICLE, bodyMd = "封面墙把今天的推送摊成一面墙。\n\n## 整页阅读\n\n点开一条就是整页阅读: 标题, 作者行, 封面, 正文一层看全, 上下滑换下一篇, 不用跳回列表再点下一条。\n\n```chart\n{\"type\": \"bar\", \"title\": \"一周补货条数\", \"unit\": \"条\", \"x\": \"d\", \"series\": [{\"key\": \"n\"}], \"data\": [{\"d\": \"周一\", \"n\": 12}, {\"d\": \"周二\", \"n\": 20}, {\"d\": \"周三\", \"n\": 8}]}\n```\n\n## 刷到底补货\n\n刷到底时客户端会叫推送 Agent 再补一批, 本机限频, 失败不打扰。",
            readingMinutes = 6,
        ),
        FeedItem(
            key = "article:quiet", title = "没有封面的长文也该一行看清", url = null,
            site = null, kind = "oss", status = null, summary = "无封面时右侧不留空位, 标题摘要照常两行三行, 底部一行收藏与阅读时长。",
            todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = FX.getLong("base") - 3_600_000L, seq = 102,
            form = FORM_ARTICLE, bodyMd = "没有封面时阅读页直接从正文开始, 不留一块空白图位。", readingMinutes = 3,
        ),
        // #896 剩余: 正文三张以上图 -> 标题摘要下方一排三图, 不出右侧封面
        FeedItem(
            key = "article:grid", title = "三张图的长文在列表里一排排开", url = null,
            site = "example.com", kind = "oss", status = null, summary = "正文里有三张以上图时, 列表行在摘要下面排三张, 右侧不再放封面小图。",
            todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = FX.getLong("base") - 7_200_000L, seq = 103,
            cover = FeedCover("https://example.com/cover.jpg", 1200, 800, "封面"),
            form = FORM_ARTICLE, bodyMd = "## 一\n\n![a](https://example.com/1.jpg)\n\n## 二\n\n![b](https://example.com/2.jpg)\n\n![c](https://example.com/3.jpg)\n\n![d](https://example.com/4.jpg)", readingMinutes = 5,
        ),
    )

    // #896 剩余: 短讯 more 指向文章时详情里一行 "长文: 标题"
    private fun withLong() = articles() + FeedItem(
        key = "brief:glance", title = "Glance 2.0 发布", url = "https://example.com/glance-news",
        site = "example.com", kind = "oss", status = null, summary = "封面墙改版上线, 长文写了为什么。",
        todo = null, until = null, heat = null, links = emptyList(), source = "开源雷达", ts = FX.getLong("base") + 60_000L, seq = 104,
        more = "article:glance",
    )

    @Test fun 短讯长文入口_暗色() = shot("feed-brief-long-dark") { WallScene(marks(), initOpen = "brief:glance", items = withLong()) }

    @Test fun 短讯长文入口_亮色() = shot("feed-brief-long-light", dark = false) { WallScene(marks(), initOpen = "brief:glance", items = withLong()) }

    // #896 小片: 作者行 推送 Agent 头像 + 名字, 计数行 群里 N 条 (App 按本群引用现算, 这里给 3 / 0)
    @Composable
    private fun ArticleList() = androidx.compose.runtime.CompositionLocalProvider(
        com.hengxin.aioa.ui.feed.LocalFeedTalkCount provides { e -> if (e.key == "article:glance") 3 else 0 },
    ) { WallScene(marks(), initChannel = FEED_ARTICLE_CHANNEL, items = articles()) }

    @Test fun 文章频道_暗色() = shot("feed-article-list-dark", test = {
        onNodeWithText("6 分钟读完").assertExists()
        onNodeWithText("没有封面的长文", substring = true).assertExists()
        onNodeWithText("群里 3 条").assertExists()
        assertTrue(onAllNodesWithText("群里 0 条").fetchSemanticsNodes().isNotEmpty())
        assertTrue(onAllNodesWithText("开源雷达").fetchSemanticsNodes().size >= 2)
    }) { ArticleList() }

    @Test fun 文章频道_亮色() = shot("feed-article-list-light", dark = false) { ArticleList() }

    // 阅读页在 VerticalPager + 滚动区里, 正文语义节点取不到 (CI 两轮实证), 只出图不做文字断言
    @Test fun 文章阅读页_暗色() = shot("feed-article-reader-dark") {
        WallScene(marks(), initOpen = "article:glance", initChannel = FEED_ARTICLE_CHANNEL, items = articles())
    }

    @Test fun 文章阅读页_亮色() = shot("feed-article-reader-light", dark = false) {
        WallScene(marks(), initOpen = "article:glance", initChannel = FEED_ARTICLE_CHANNEL, items = articles())
    }

    // #896 群里聊这条: 阅读页文末列本群聊这篇的消息 + 带引用输入框; 从文章行 "群里 N 条" 进来直接滚到这里 (toTalk)
    private val talkHost = object : com.hengxin.aioa.ui.feed.FeedTalkHost {
        override fun lines(it: FeedItem) = listOf(
            com.hengxin.aioa.ui.feed.FeedTalkLine("t1", "小林", "> Glance 2.0\n封面墙那张图太好看了, 想要同款", FX.getLong("base") + 120_000L),
            com.hengxin.aioa.ui.feed.FeedTalkLine("t2", "开源雷达", "刷到底补货是按群 15 分钟一次, 不会刷屏", FX.getLong("base") + 300_000L),
        )
        override fun send(it: FeedItem, text: String) = true
    }

    @Composable
    private fun TalkScene() = androidx.compose.runtime.CompositionLocalProvider(com.hengxin.aioa.ui.feed.LocalFeedTalk provides talkHost) {
        com.hengxin.aioa.ui.feed.FeedArticleBody(articles().first { it.key == "article:glance" }, marks(), com.hengxin.aioa.ui.feed.FeedPeekActions({}, {}, {}), androidx.compose.ui.Modifier.fillMaxSize(), toTalk = true)
    }

    @Test fun 群里聊这条_暗色() = shot("feed-article-talk-dark", test = {
        onNodeWithText("群里聊这条").assertExists()
        onNodeWithText("封面墙那张图太好看了, 想要同款").assertExists()
    }) { TalkScene() }

    @Test fun 群里聊这条_亮色() = shot("feed-article-talk-light", dark = false) { TalkScene() }

    @Test fun 封面与筛选规则() {
        val kinds = ITEMS.associate { it.key to feedCoverKind(it) }
        assertEquals(FeedCoverKind.TREND, kinds[DDR5])
        assertEquals(FeedCoverKind.IMAGE, kinds["oss:glanceapp/glance"])
        assertEquals(FeedCoverKind.TEXT, kinds[FLU])
        assertEquals(2, ITEMS.count { it.cover != null }, "样例里两条带封面")
        ITEMS.mapNotNull { it.cover }.forEach { c -> assertEquals(true, feedCoverAspect(c) in 0.75f..(16f / 9f)) }
        val m = marks()
        assertEquals(ITEMS.size - 1, feedWallShown(ITEMS, m, null, null).size, "噪音不上墙")
        assertEquals(listOf(DDR5), feedWallShown(ITEMS, m, null, FeedPick.FAV).map { it.key })
        assertEquals(ITEMS.count { it.kind == "oss" }, feedWallShown(ITEMS, m, "oss", null).size)
        assertEquals(true, feedWallMeta(ITEMS.first()).size in 2..3, "来源 · 时间 · 至多一个数字")
    }

    // #1151: 下限之前收进库的 2 点走势: 墙上那一行不画走势条 (不出现价与折线), 只剩标题与摘要
    private fun twoPoint(): List<FeedItem> {
        val base = ITEMS.first { it.key == DDR5 }
        val two = base.copy(key = "price:two-point", title = "金百达 DDR5 6000 16G×2 两次报价", summary = "上周 899, 今天 1069, 只抓到两次价格。", verdict = null, why = null, seq = 99, ts = FX.getLong("base") + 60_000L, series = base.series!!.copy(values = listOf(899.0, 1069.0), at = null, low = null, high = null))
        return listOf(two) + ITEMS
    }

    @Test fun 两点走势不画图_暗色() = shot("feed-two-point-dark", test = {
        onNodeWithText("两次报价", substring = true).assertExists()
        onNodeWithText("¥1,069").assertDoesNotExist()
    }) { WallScene(marks(), items = twoPoint()) }

    // #1151: 阅读页走势横拖读数: 手指按在图上往右拖, 气泡跟手写 "日期 价格", 页面不跟着滑走 (阅读页的左右滑不抢图上的横拖)
    @Test fun 详情走势横拖读数_暗色() = shot("feed-detail-drag-read-dark", test = {
        val y = CHART_Y_DP * SCALE
        onRoot().performTouchInput {
            down(Offset(DRAG_FROM_DP * SCALE, y))
            repeat(DRAG_STEPS) { i -> moveTo(Offset((DRAG_FROM_DP + (DRAG_TO_DP - DRAG_FROM_DP) * (i + 1) / DRAG_STEPS) * SCALE, y)) }
        }
        mainClock.advanceTimeBy(OPEN_SETTLE_MS)
        val left = onNodeWithText("建议: 等").fetchSemanticsNode().boundsInRoot.left
        assertEquals(true, left < STILL_LEFT_DP * SCALE, "横拖读数时阅读页不跟着滑走 (判词左缘 $left px)")
    }) { WallScene(marks(), initOpen = DDR5) }
}
