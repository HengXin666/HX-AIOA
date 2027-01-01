package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.click
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 消息菜单两端同一张表 (#530, docs/design/chat-rules.md 第 4 条, Web #2563): 回复, 复制, 转发, 收藏, 多选, 撤回, 删除, 更多 (精选, 存到网盘, 议题 ...)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val PICK = "精选"

private val ME = Who("me", "真白", WhoKind.Me, Color(0xFF9DB4FF))
private val LIN = Who("lm", "林木", WhoKind.Person, Color(0xFFFBBF24))

// 同 App GroupRoomParts 给的 (自己的消息能撤回), ChatRoom 在前面放 回复 / 复制, 末尾收进更多的 选择文本
private fun menu(hit: () -> Unit) = listOf(
    ChatAction("forward", "转发") {}, ChatAction("star", "收藏") {}, ChatAction("square-check", "多选") {},
    ChatAction("undo-2", "撤回") {}, ChatAction("trash-2", "删除", danger = true) {},
    ChatAction("sparkles", PICK, more = true) { hit() }, ChatAction("hard-drive", "存到网盘", more = true) {},
    ChatAction("topic-new", "拉出议题", more = true) {}, ChatAction("topic-put", "放进议题…", more = true) {},
)

@Composable
private fun Page(hit: () -> Unit) {
    val room = remember {
        ChatRoomState(ME) { "22:08" }.apply {
            append(ChatMsg("a1", LIN, "登录页白屏那个我看了, 是缓存的问题", "22:01"), animate = false)
            append(ChatMsg("a2", ME, "好, 我把截图发到群文件", "22:02"), animate = false)
            names = true
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun actions(msg: ChatMsg) = menu(hit)
        }
    }
    ChatRoom(room, handler, "菜单顺序", count = 2)
}

@OptIn(ExperimentalTestApi::class)
class MessageMenuOrderShotTest {
    @Test
    fun 常用项在前收起的进更多() {
        val all = listOf(ChatAction("message-square-reply", "回复") {}, ChatAction("copy", "复制") {}) + menu {}
        assertEquals(listOf("回复", "复制", "转发", "收藏", "多选", "撤回", "删除", CHAT_MENU_MORE), menuPage(all, false) {}.map { it.label })
        assertEquals(listOf(PICK, "存到网盘", "拉出议题", "放进议题…"), menuPage(all, true) {}.map { it.label })
        // 没有收起的项就不画 更多
        assertEquals(listOf("回复", "复制"), menuPage(all.take(2), false) {}.map { it.label })
    }

    @Test
    fun 长按出常用项点更多换成收起的() {
        var hits = 0
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = true, radius = AIOA_RADIUS)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { Page { hits++ } } }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            onNodeWithText("好, 我把截图发到群文件", substring = true).performTouchInput { longClick() }
            mainClock.advanceTimeBy(SETTLE_MS)
            assertTrue(onAllNodesWithText(PICK).fetchSemanticsNodes().isEmpty(), "$PICK 应收在更多里")
            onRoot().captureRoboImage("$OUT/35-menu-order.png")
            onNodeWithText(CHAT_MENU_MORE).performTouchInput { click() }
            mainClock.advanceTimeBy(SETTLE_MS)
            assertTrue(onAllNodesWithText("转发").fetchSemanticsNodes().isEmpty(), "点了更多只剩收起的项")
            onRoot().captureRoboImage("$OUT/36-menu-more.png")
            onNodeWithText(PICK).performTouchInput { click() }
            mainClock.advanceTimeBy(SETTLE_MS)
        }
        assertEquals(1, hits, "$PICK 没点到")
    }
}
