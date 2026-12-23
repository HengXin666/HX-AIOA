package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private val ME = Who("me", "我", WhoKind.Me, Color.Gray)
private val PEER = Who("p", "小明", WhoKind.Person, Color.Gray)

/**
 * 退出议题回到进去前的位置 (#1088): 群流页进议题时整页拆掉, 回来时同一个 ChatRoomState 还在,
 * 线程停在原处, 不跳到底部; 离开期间来了新消息也不挪位置, 只记到右下的新消息条数里。
 */
@OptIn(ExperimentalTestApi::class)
class ChatKeepPlaceTest {
    private fun room() = ChatRoomState(ME).apply {
        (1..40).forEach { i -> append(ChatMsg("m$i", PEER, "第 $i 条", "20:00", divider = ""), animate = false) }
    }

    private val handler = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, Face.Person(null)) }
    }

    // shown 为假时群流页不在组合里 (同 App 打开议题时 ChatScreen 只画议题页)
    private fun keep(name: String?, added: Int, away: ChatRoomState.() -> Unit) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val room = room().apply { land("m10") }
        var shown by mutableStateOf(true)
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true)) { if (shown) ChatRoom(room, handler, "群") else Box(Modifier.fillMaxSize()) }
            }
        }
        waitForIdle()
        val before = onNodeWithText("第 12 条").assertExists().getBoundsInRoot().top
        name?.let { onRoot().captureRoboImage("$OUT/$it-1-before.png") }
        val fresh = room.unread
        onNodeWithText(jumpLabel(fresh)).assertExists()
        shown = false
        waitForIdle()
        room.away()
        shown = true
        waitForIdle()
        assertEquals(before, onNodeWithText("第 12 条").assertExists().getBoundsInRoot().top, "回来后应停在原处")
        name?.let { onRoot().captureRoboImage("$OUT/$it-2-after.png") }
        // 右下的新消息条数接着离开前的数, 离开期间到的加上
        onNodeWithText(jumpLabel(fresh + added)).assertExists()
    }

    @Test
    fun 离开再回来停在原处() = keep("1088-topic-back", 0) {}

    @Test
    fun 离开期间来了新消息_位置不动_新消息记数() = keep(null, 1) { append(ChatMsg("m41", PEER, "第 41 条", "20:01", divider = "")) }
}
