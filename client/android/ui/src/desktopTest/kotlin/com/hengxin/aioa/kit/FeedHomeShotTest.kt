package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FeedRels
import com.hengxin.aioa.ui.feed.FEED_ASIDE_TITLE
import com.hengxin.aioa.ui.feed.FeedAsideHead
import com.hengxin.aioa.ui.feed.FeedCardBody
import com.hengxin.aioa.ui.feed.FeedGroupHead
import com.hengxin.aioa.ui.feed.FeedHomeBar
import com.hengxin.aioa.ui.feed.FeedMarkStore
import com.hengxin.aioa.ui.feed.LocalFeedTags
import com.hengxin.aioa.ui.feed.REL_PANEL_TITLE
import com.hengxin.aioa.ui.feed.REL_WRONG_TOAST
import com.hengxin.aioa.ui.feed.REL_WRONG_UNDO
import com.hengxin.aioa.ui.feed.HOME_TAGS
import com.hengxin.aioa.ui.feed.feedHeadsOf
import com.hengxin.aioa.ui.feed.feedHome
import com.hengxin.aioa.ui.feed.feedHomeItems
import com.hengxin.aioa.ui.feed.homeFixture
import com.hengxin.aioa.ui.feed.homeSince
import com.hengxin.aioa.ui.feed.parseFeedTags
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.time.Duration.Companion.minutes
import kotlin.test.Test

// 首屏按事分组 (#732) 的真件截图: 信息流列表的首屏 (FeedHomeBar, 组头, 卡片, 顺便看看), 依据展开, 关联错了之后;
// 条目取共享样例 protocol/fixtures/feed/home.json (与 Web ?mock=feed&ch=home 同一份); 412 dp 宽 2 倍, 暗色铺内置壁纸, 亮色对照, 减弱动效
private const val W = 412
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/feed"
private const val SETTLE_MS = 1600L
private const val TOAST_SETTLE_MS = 400L
private val SHOT_TIMEOUT = 10.minutes
private const val WALL_DIM = 0.35f
private val TAGS = parseFeedTags(HOME_TAGS)
private val PAD = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 24.dp)
private val GAP = Arrangement.spacedBy(10.dp)
private const val NTFY = "gh:ntfy"
private const val WM = "gh:worldmonitor"

/** 信息流的今天页 (同 App FeedView 的列表): 首屏几段, 卡片是 FeedCardBody; [aside] 顺便看看展开。 */
@Composable
private fun HomeScene(marks: FeedMarkStore, aside: Boolean = false) {
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val (items, batches) = remember { homeFixture() }
    val home = feedHome(items, homeSince(), feedHeadsOf(batches)) { marks.relWrong(it) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PAD, verticalArrangement = GAP) {
        feedHomeItems(home, aside, {}) { FeedCardBody(it, marks, Modifier.fillMaxWidth()) {} }
    }
}

/** 一件事的组: 组头 + 卡片, [pin] 那张的依据展开。 */
@Composable
private fun GroupScene(marks: FeedMarkStore, pin: String) {
    val (items, batches) = remember { homeFixture() }
    val g = feedHome(items, homeSince(), feedHeadsOf(batches)).groups.first()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PAD, verticalArrangement = GAP) {
        item { FeedGroupHead(g) }
        items(g.items, key = { it.key }) { FeedCardBody(it, marks, Modifier.fillMaxWidth(), relPin = pin) {} }
    }
}

/** 顺便看看展开的那一段 (顶上一行 + 头 + 卡片), 跟着标记重新分组; [pin] 那张的依据展开。 */
@Composable
private fun AsideScene(marks: FeedMarkStore, pin: String? = null) {
    @Suppress("UNUSED_VARIABLE") val v = marks.version
    val (items, batches) = remember { homeFixture() }
    val home = feedHome(items, homeSince(), feedHeadsOf(batches)) { marks.relWrong(it) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PAD, verticalArrangement = GAP) {
        item { FeedHomeBar(home) }
        item { FeedAsideHead(home.aside.size, true) {} }
        items(home.aside, key = { it.key }) { FeedCardBody(it, marks, Modifier.fillMaxWidth(), relPin = pin) {} }
    }
}

@OptIn(ExperimentalTestApi::class)
class FeedHomeShotTest {
    private fun shot(name: String, h: Int, dark: Boolean = true, test: DesktopComposeUiTest.() -> Unit = {}, body: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt(), EmptyCoroutineContext, EmptyCoroutineContext, SHOT_TIMEOUT) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
            setContent {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalDensity provides Density(SCALE), LocalFeedTags provides TAGS) {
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
        }

    private fun homeChecks(t: DesktopComposeUiTest) = with(t) {
        onNodeWithText("要你处理 1").assertExists()
        onNodeWithText("推送类开源没有新秀", substring = true).assertExists()
        onNodeWithText("新 1 条 · 判词 等", substring = true).assertExists()
        onNodeWithText(FEED_ASIDE_TITLE).assertExists()
    }

    @Test fun 首屏分组_暗色() = shot("feed-home-dark", 1900, test = { homeChecks(this) }) { HomeScene(MemMarks()) }

    @Test fun 首屏分组_亮色() = shot("feed-home-light", 1900, dark = false) { HomeScene(MemMarks()) }

    @Test fun 顺便看看展开_暗色() = shot("feed-aside-dark", 1300, test = { onNodeWithText("OpenPilot 1.0").assertExists() }) { AsideScene(MemMarks()) }

    @Test fun 顺便看看展开_亮色() = shot("feed-aside-light", 1300, dark = false) { AsideScene(MemMarks()) }

    @Test fun 关联依据展开_暗色() = shot("feed-rel-dark", 1300, test = {
        onNodeWithText(REL_PANEL_TITLE).assertExists()
        onNodeWithText(FeedRels.WRONG).assertExists()
    }) { GroupScene(MemMarks(), NTFY) }

    @Test fun 关联依据展开_亮色() = shot("feed-rel-light", 1300, dark = false) { GroupScene(MemMarks(), NTFY) }

    private fun wrongShot(name: String, dark: Boolean) {
        val marks = MemMarks()
        shot(name, 1500, dark, test = {
            runOnIdle { marks.toggleRel(WM) }
            mainClock.advanceTimeBy(TOAST_SETTLE_MS)
            // toast 只在铺了壁纸的场景画 (同 FeedDeepShotTest 噪音后提示只拍暗色)
            if (dark) onNodeWithText(REL_WRONG_TOAST).assertExists()
            onNodeWithText(REL_WRONG_UNDO).assertExists()
        }) { AsideScene(marks, WM) }
        KitToastState.current = null
    }

    @Test fun 关联错了之后_暗色() = wrongShot("feed-rel-wrong-dark", true)

    @Test fun 关联错了之后_亮色() = wrongShot("feed-rel-wrong-light", false)
}
