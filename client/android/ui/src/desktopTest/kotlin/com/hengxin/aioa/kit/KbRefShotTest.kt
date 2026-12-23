package com.hengxin.aioa.kit

import com.hengxin.hxui.*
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
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.proto.KbRefs
import com.hengxin.aioa.ui.chat.KbRefLine
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

// 知识库引用 (#953 第三切片): 服务端核对过的 data.kb 在气泡下一行画 (App GroupRoomPage below 同, Web chat/KbRefs.tsx 同);
// ok 的同群议题与群精选 (#971) 可点 "引用 · 标题", 越权的只一行 "另有 N 条引用不可见" (不露标题), 没有 data.kb 的旧消息什么都不画
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L

private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val A = Who("ctx:a", "调度桥接实测-01", WhoKind.Agent, Color.Unspecified)

private const val OK_TITLE = "桥接 502 排查"
private const val SECRET = "别的群的机密议题"
private const val PICK_TITLE = "新桥接建对话只等 20 秒, 改 60 秒"
// 服务端只给越权引用 ok: false 与来源 id, 不给标题; 这里故意带上 SECRET 验证客户端也不画
private val KB = """[{"source":"topic","ref":"12","ok":true,"title":"$OK_TITLE","room":"g1","topic":12},{"source":"topic","ref":"12","ok":true,"title":"$OK_TITLE","room":"g1","topic":12},{"source":"topic","ref":"99","ok":false,"title":"$SECRET"},{"source":"handoff","ref":"ctx_x","ok":false},{"source":"pick","ref":"g1/88","ok":true,"title":"$PICK_TITLE","room":"g1","seq":88},{"source":"pick","ref":"g9/5","ok":false}]"""

private val MSGS = listOf(
    ChatMsg("m1", ME, "@调度桥接实测-01 桥接要不要注入知识库?", "21:10"),
    ChatMsg("m2", A, "不注入, 按 [kb:topic:12] 的结论; 另见 [kb:topic:99] 与 [kb:handoff:ctx_x]", "21:11", replyTo = "m1"),
    ChatMsg("m3", A, "旧消息: 没有 data.kb 的照旧只显示正文 [kb:topic:12]", "21:12"),
)

@Composable
private fun KbRoom(opened: MutableList<Long>) {
    val room = remember { ChatRoomState(ME) { "21:13" } }
    LaunchedEffect(Unit) { room.messages.clear(); room.messages.addAll(MSGS) }
    val chips = remember { KbRefs.chips(KB) }
    val h = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) }
        override fun after(msg: ChatMsg): (@Composable () -> Unit)? = if (msg.id == "m2") ({ KbRefLine(chips, { opened += it.topic }) }) else null
    }
    ChatRoom(room, h, "HX-AIOA 开发", count = 3)
}

@OptIn(ExperimentalTestApi::class)
class KbRefShotTest {
    private fun shot(dark: Boolean, name: String) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val opened = mutableListOf<Long>()
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { KbRoom(opened) } }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onAllNodesWithText("${KbRefs.LABEL} · $OK_TITLE").assertCountEquals(1)
        onAllNodesWithText("${KbRefs.LABEL} · $PICK_TITLE").assertCountEquals(1)
        onNodeWithText(KbRefs.hiddenText(3)).assertExists()
        onAllNodesWithText(SECRET, substring = true).assertCountEquals(0)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 引用亮色() = shot(false, "13-kb-refs-light")

    @Test fun 引用暗色() = shot(true, "13-kb-refs-dark")

    @Test fun 解析规则() {
        val c = KbRefs.chips(KB)
        assertEquals(listOf(12L, 0L), c.shown.map { it.topic })
        assertEquals(88L, c.shown[1].seq, "群精选 (#971) 带 seq, 点了定位到那条")
        assertEquals(3, c.hidden)
        assertEquals(true, KbRefs.chips(null).empty)
        assertEquals(true, KbRefs.chips("not json").empty)
    }
}
