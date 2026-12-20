package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FeedRels
import com.hengxin.aioa.ui.feed.FEED_ASIDE_TITLE
import com.hengxin.aioa.ui.feed.FEED_MOVED_TEXT
import com.hengxin.aioa.ui.feed.FeedCardBody
import com.hengxin.aioa.ui.feed.FeedMarkStore
import com.hengxin.aioa.ui.feed.FeedPage
import com.hengxin.aioa.ui.feed.FeedTab
import com.hengxin.aioa.ui.feed.HOME_TAGS
import com.hengxin.aioa.ui.feed.LocalFeedTags
import com.hengxin.aioa.ui.feed.REL_PANEL_TITLE
import com.hengxin.aioa.ui.feed.REL_WRONG_TOAST
import com.hengxin.aioa.ui.feed.REL_WRONG_UNDO
import com.hengxin.aioa.ui.feed.feedGroupMore
import com.hengxin.aioa.ui.feed.feedHeadsOf
import com.hengxin.aioa.ui.feed.homeFixture
import com.hengxin.aioa.ui.feed.homeSince
import com.hengxin.aioa.ui.feed.parseFeedTags
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.time.Duration.Companion.minutes
import kotlin.test.Test

// 首屏按事分组 (#732) 的真件截图: 整个信息流页 FeedPage (页签, 类别, 顶上概览, 打断卡, 组, 关系不大的; 同 App FeedView), 卡片是 FeedCardBody;
// 条目取共享样例 protocol/fixtures/feed/home.json (与 Web ?mock=feed&ch=home 同一份); 412 dp 宽 2 倍, 暗色铺内置壁纸, 亮色对照, 减弱动效
// 交互都走界面: 点组头折叠, 点概览跳到那一段, 关联错了走 marks.toggleRel (同卡上按钮), toast 与原组占位都是真件
private const val W = 412
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/feed"
private const val SETTLE_MS = 1600L
private const val TOAST_SETTLE_MS = 400L
private const val JUMP_SETTLE_MS = 1200L
private val SHOT_TIMEOUT = 10.minutes
private const val WALL_DIM = 0.35f
private val TAGS = parseFeedTags(HOME_TAGS)
private const val NTFY = "gh:ntfy"
private const val WM = "gh:worldmonitor"
private const val IDEA = "内存涨价 → 海力士"

/** 信息流的全部页 (同 App FeedView): [pin] 那张的依据一开始展开。 */
@Composable
private fun PageScene(marks: FeedMarkStore, pin: String? = null) {
    val (items, batches) = remember { homeFixture() }
    FeedPage(items, marks, homeSince(), feedHeadsOf(batches), 0L, initTab = FeedTab.ALL) { FeedCardBody(it, marks, Modifier.fillMaxWidth(), relPin = pin) {} }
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
            KitToastState.current = null
        }

    private fun DesktopComposeUiTest.jump(chip: String) {
        onNodeWithText(chip).performClick()
        mainClock.advanceTimeBy(JUMP_SETTLE_MS)
    }

    private fun homeChecks(t: DesktopComposeUiTest) = with(t) {
        // 概览各格只算新到的: 1 + 2 + 1 + 3 = 7 (r1 评审)
        onNodeWithText("上次打开", substring = true).assertTextContains("新增 7 条", substring = true)
        listOf("要你处理 1", "HX-AIOA 2", "$IDEA 1", "$FEED_ASIDE_TITLE 3").forEach { onNodeWithText(it).assertExists() }
        // 一层看全 (#851): 组里的卡全部露出, 没有 "还有 N 条"
        onNodeWithText(feedGroupMore(1)).assertDoesNotExist()
        onNodeWithText("推送类开源没有新秀", substring = true).assertExists()
        onNodeWithText("新 1 条 · 判词「等」", substring = true).assertExists()
    }

    @Test fun 首屏分组_暗色() = shot("feed-home-dark", 1750, test = { homeChecks(this) }) { PageScene(MemMarks()) }

    @Test fun 首屏分组_亮色() = shot("feed-home-light", 1750, dark = false) { PageScene(MemMarks()) }

    // 整页: 折起点子那一组, 标 worldmonitor 关联错了 → 原组留 "已移到关系不大的 · 撤销", 底部 toast 带撤销
    private fun pageShot(name: String, dark: Boolean) {
        val marks = MemMarks()
        shot(name, 1500, dark, test = {
            // 组里卡片全露后 (#851) 页变长, 组头可能在视口外: 直接触发点击动作, 不靠坐标
            onNodeWithText(IDEA).performSemanticsAction(SemanticsActions.OnClick)
            runOnIdle { marks.toggleRel(WM) }
            mainClock.advanceTimeBy(TOAST_SETTLE_MS)
            onNodeWithText(FEED_MOVED_TEXT, substring = true).assertExists()
            if (dark) onNodeWithText(REL_WRONG_TOAST).assertExists()
            onNodeWithText("判词「等」", substring = true).assertDoesNotExist()
        }) { PageScene(marks) }
    }

    @Test fun 整页折叠与关联错了_暗色() = pageShot("feed-page-dark", true)

    @Test fun 整页折叠与关联错了_亮色() = pageShot("feed-page-light", false)

    @Test fun 关系不大的展开_暗色() = shot("feed-aside-dark", 1300, test = {
        jump("$FEED_ASIDE_TITLE 3")
        onNodeWithText("OpenPilot 1.0", substring = true).assertExists()
    }) { PageScene(MemMarks()) }

    @Test fun 关系不大的展开_亮色() = shot("feed-aside-light", 1300, dark = false, test = { jump("$FEED_ASIDE_TITLE 3") }) { PageScene(MemMarks()) }

    @Test fun 关联依据展开_暗色() = shot("feed-rel-dark", 1400, test = {
        jump("HX-AIOA 2")
        onNodeWithText(REL_PANEL_TITLE).assertExists()
        onNodeWithText(FeedRels.WRONG).assertExists()
    }) { PageScene(MemMarks(), NTFY) }

    @Test fun 关联依据展开_亮色() = shot("feed-rel-light", 1400, dark = false, test = { jump("HX-AIOA 2") }) { PageScene(MemMarks(), NTFY) }

    // 关联错了之后: 跳到关系不大的看那张卡 (胶囊划掉, 强弱徽标去掉, "关联错了" 单独一行), toast 带撤销
    private fun wrongShot(name: String, dark: Boolean) {
        val marks = MemMarks()
        shot(name, 1500, dark, test = {
            runOnIdle { marks.toggleRel(WM) }
            mainClock.advanceTimeBy(TOAST_SETTLE_MS)
            jump("$FEED_ASIDE_TITLE 4")
            if (dark) onNodeWithText(REL_WRONG_TOAST).assertExists()
            onNodeWithText(REL_WRONG_UNDO).assertExists()
        }) { PageScene(marks, WM) }
    }

    @Test fun 关联错了之后_暗色() = wrongShot("feed-rel-wrong-dark", true)

    @Test fun 关联错了之后_亮色() = wrongShot("feed-rel-wrong-light", false)
}
