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
import androidx.compose.ui.test.getBoundsInRoot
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

// 长按菜单靠边 (#888): 顶 / 底 / 左右靠边 / 比屏还高的消息, 菜单整块在消息区里, "拉出议题" 点得到 (不被输入栏盖住)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val NEW_TOPIC = "拉出议题"

private val ME = Who("me", "真白", WhoKind.Me, Color(0xFF9DB4FF))
private val LIN = Who("lm", "林木", WhoKind.Person, Color(0xFFFBBF24))
private val LONG = (1..60).joinToString("") { "第 $it 行: 登录页白屏的排查记录, 一行一行往下写。\n" }

// 同 App 群聊长按菜单 (ChatRoom 固定三项 + GroupRoomParts + GroupTopics): 两行, 议题两项在第二行
private fun menu(hit: () -> Unit) = listOf(
    ChatAction("forward", "转发") {}, ChatAction("star", "收藏") {}, ChatAction("square-check", "多选") {},
    ChatAction("topic-new", NEW_TOPIC) { hit() }, ChatAction("topic-put", "放进议题…") {}, ChatAction("sparkles", "精选") {},
    ChatAction("undo-2", "撤回") {}, ChatAction("trash-2", "删除", danger = true) {},
)

@Composable
private fun Page(msgs: List<ChatMsg>, hit: () -> Unit) {
    val room = remember { ChatRoomState(ME) { "22:08" }.apply { msgs.forEach { append(it, animate = false) }; names = true } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun actions(msg: ChatMsg) = menu(hit)
        }
    }
    ChatRoom(room, handler, "议题长按", count = 2)
}

@OptIn(ExperimentalTestApi::class)
class MessageMenuEdgeShotTest {
    private fun run(msgs: List<ChatMsg>, press: String?, name: String) {
        var hits = 0
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = true)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { Page(msgs) { hits++ } } }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            // press 为 null: 长按屏上最靠顶的那条 (列表从底往上排, 更早的在屏外不组合)
            val target = press ?: msgs.map { it.text }.first { t -> onAllNodesWithText(t).fetchSemanticsNodes().isNotEmpty() }
            onNodeWithText(target, substring = true).performTouchInput { longClick() }
            mainClock.advanceTimeBy(SETTLE_MS)
            val root = onRoot().getBoundsInRoot()
            val item = onNodeWithText(NEW_TOPIC).getBoundsInRoot()
            assertTrue(item.top >= root.top && item.bottom <= root.bottom && item.left >= root.left && item.right <= root.right, "$NEW_TOPIC 出屏: $item")
            onRoot().captureRoboImage("$OUT/$name.png")
            onNodeWithText(NEW_TOPIC).performTouchInput { click() }
            mainClock.advanceTimeBy(SETTLE_MS)
        }
        assertEquals(1, hits, "$NEW_TOPIC 没点到")
    }

    private val short = listOf(
        ChatMsg("a1", LIN, "最上面这条靠顶", "22:01"),
        ChatMsg("a2", ME, "右边靠边的我的消息", "22:02"),
        ChatMsg("a3", LIN, "左边靠边的别人的消息", "22:03"),
        ChatMsg("a4", ME, "最下面这条贴着输入栏", "22:04"),
    )

    @Test fun 靠底的消息() = run(short, "最下面这条贴着输入栏", "30-menu-edge-bottom")
    @Test fun 靠右的消息() = run(short, "右边靠边的我的消息", "31-menu-edge-right")
    @Test fun 靠左的消息() = run(short, "左边靠边的别人的消息", "32-menu-edge-left")
    @Test fun 比屏还高的消息() = run(listOf(ChatMsg("b1", LIN, "开头", "22:00"), ChatMsg("b2", LIN, LONG, "22:01")), "第 30 行", "33-menu-edge-tall")
    @Test fun 靠顶的消息() = run((1..30).map { ChatMsg("c$it", if (it % 2 == 0) ME else LIN, "第 $it 条消息。", "22:${10 + it}") }, null, "34-menu-edge-top")
}
