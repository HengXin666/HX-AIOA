package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.proto.Reactions
import com.hengxin.aioa.ui.chat.ReactPickRow
import com.hengxin.aioa.ui.chat.ReactWhoBody
import com.hengxin.aioa.ui.chat.ReactionRow
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// 表情反应 (#999 安卓片, 对标 Telegram): 气泡下一行表情胶囊 (我贴过的高亮), 长按菜单顶上一排快捷表情, 谁贴了按表情分段; App GroupRoomPage 同一份画法
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L

private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val A = Who("u1", "月见里澪", WhoKind.Person, Color.Unspecified)
private val B = Who("ctx:a", "调度桥接实测-01", WhoKind.Agent, Color.Unspecified)

private val RX = """[{"emoji":"👍","users":[{"id":"u1","name":"月见里澪"},{"id":"me","name":"HX"},{"id":"ctx:a","name":"调度桥接实测-01"}]},{"emoji":"🎉","users":[{"id":"u1","name":"月见里澪"}]},{"emoji":"❤️","users":[{"id":"me","name":"HX"}]}]"""
private val RX2 = """[{"emoji":"😂","users":[{"id":"u1","name":"月见里澪"},{"id":"ctx:a","name":"调度桥接实测-01"}]}]"""
// 自己的消息也贴上, 看胶囊行靠气泡右缘
private val RX3 = """[{"emoji":"👀","users":[{"id":"u1","name":"月见里澪"}]}]"""

private val MSGS = listOf(
    ChatMsg("m1", A, "#1014 服务端表情反应已合, 安卓也接上吧", "14:02"),
    ChatMsg("m2", ME, "收到, 气泡下面一排表情, 长按出快捷表情", "14:03", replyTo = "m1"),
    ChatMsg("m3", B, "Web 端 #1004 同一套快捷表情: 👍 ❤️ 😂 🎉 👀 🙏", "14:05"),
)

@Composable
private fun ReactRoom(menu: String? = null) {
    val room = remember { ChatRoomState(ME) { "14:06" } }
    LaunchedEffect(Unit) {
        room.messages.clear(); room.messages.addAll(MSGS)
        room.menuFor = menu
    }
    val rx = remember { mapOf("m1" to Reactions.parse(RX), "m2" to Reactions.parse(RX3), "m3" to Reactions.parse(RX2)) }
    val h = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) }
        override fun after(msg: ChatMsg): (@Composable () -> Unit)? = rx[msg.id]?.let { l -> { ReactionRow(l, ME.id, {}, {}) } }
        override fun menuTop(msg: ChatMsg, close: () -> Unit): (@Composable () -> Unit)? = { ReactPickRow(rx[msg.id].orEmpty(), ME.id) { close() } }
    }
    ChatRoom(room, h, "HX-AIOA 开发", count = 3)
}

@OptIn(ExperimentalTestApi::class)
class ReactionShotTest {
    private fun shot(dark: Boolean, name: String, body: @Composable () -> Unit, check: ComposeUiTest.() -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            check()
            onRoot().captureRoboImage("$OUT/$name.png")
        }

    private fun row(dark: Boolean, name: String) = shot(dark, name, { ReactRoom() }) {
        onNodeWithText("3", useUnmergedTree = true).assertExists()
        onAllNodesWithText(Reactions.WHO_TITLE, useUnmergedTree = true).assertCountEquals(3)
    }

    @Test fun 表情条亮色() = row(false, "14-reactions-light")

    @Test fun 表情条暗色() = row(true, "14-reactions-dark")

    // 菜单贴着被按的那条弹 (#999 评审): 别人的贴气泡左缘, 自己的贴右缘
    private fun pick(dark: Boolean, name: String, id: String) = shot(dark, name, { ReactRoom(id) }) {
        Reactions.QUICK.forEach { onAllNodesWithText(it, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty() || error("缺快捷表情 $it") }
    }

    @Test fun 长按快捷表情别人的() = pick(false, "14-reactions-pick-light", "m3")

    @Test fun 长按快捷表情自己的() = pick(true, "14-reactions-pick-dark", "m2")

    // 谁贴了: 同 App Sheet, 遮罩压暗聊天 (点遮罩收起), 弹层贴底
    private fun who(dark: Boolean, name: String) = shot(dark, name, { ShotSheet({ ReactRoom() }) { ReactWhoBody(Reactions.parse(RX), ME.id, "🎉") } }) {
        // 我在 👍 与 ❤️ 两段里各一行
        onAllNodesWithText(Reactions.YOU, useUnmergedTree = true).assertCountEquals(2)
        onNodeWithText("🎉  1 人", useUnmergedTree = true).assertExists()
    }

    @Test fun 谁贴了亮色() = who(false, "14-reactions-who-light")

    @Test fun 谁贴了暗色() = who(true, "14-reactions-who-dark")
}
