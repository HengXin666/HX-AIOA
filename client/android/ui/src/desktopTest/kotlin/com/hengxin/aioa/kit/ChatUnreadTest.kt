package com.hengxin.aioa.kit

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private const val W = 412
private const val H = 915
private val ME = Who("me", "我", WhoKind.Me, Color.Gray)
private val PEER = Who("p", "小明", WhoKind.Person, Color.Gray)

/** 打开会话停在第一条未读 (#399, 同 Web #408): 分隔线 "以下为新消息" 停在线程顶部, 右下报下面的新消息条数, 右上 "n 条未读" 点了才跳。 */
@OptIn(ExperimentalTestApi::class)
class ChatUnreadTest {
    // 40 条, 第 10 条起是未读 (第 35 条是自己发的): 下面超过一屏
    private fun room() = ChatRoomState(ME).apply {
        (1..40).forEach { i -> append(ChatMsg("m$i", if (i == 35) ME else PEER, "第 $i 条", "20:00", divider = ""), animate = false) }
    }

    private val handler = object : ChatRoomHandler {
        var asked = 0
        override suspend fun send(msg: ChatMsg) = true
        override fun onUnreadAbove() { asked++ }
        val seen = mutableListOf<String>()
        override fun onSeen(id: String) { seen += id }
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, Face.Person(null)) }
    }

    @Test
    fun 浮条文案与新消息条数同Web() {
        assertEquals("3 条新消息", jumpLabel(3))
        assertEquals("回到最新", jumpLabel(0))
        val msgs = room().messages
        assertEquals(10, freshFrom(msgs, "m30"))
        assertEquals(30, freshFrom(msgs, "m10"))
        assertEquals(0, freshFrom(msgs, "nope"))
    }

    @Test
    fun 新消息条数只数看到那条之后别人发的_同协议newSince() {
        val msgs = room().messages + ChatMsg("n1", PEER, "撤回了一条消息", "20:01", notice = true)
        // 看到 m30: 后面 10 条里 m35 是自己的, 提示行不算
        assertEquals(9, freshAfter(msgs, "m30"))
        // 一条都没看过: 全数 (40 条去掉自己的 1 条)
        assertEquals(39, freshAfter(msgs, null))
        // 看到的是最后一条, 或那条已被删: 0
        assertEquals(0, freshAfter(msgs, "n1"))
        assertEquals(0, freshAfter(msgs, "gone"))
        // 停在分隔线 (m10) 时看到的是它上面那条, 与 freshFrom 同数
        assertEquals(freshFrom(msgs, "m10"), freshAfter(msgs, "m9"))
    }

    @Test
    fun 落在第一条未读_分隔线在顶部_右下报下面的条数() = runDesktopComposeUiTest(W, H) {
        val room = room().apply { unreadLine = "m10"; land("m10") }
        setContent { AioaTheme(Appearance(dark = true)) { ChatRoom(room, handler, "群") } }
        waitForIdle()
        val line = onNodeWithText(CHAT_NEW_BELOW).assertExists().getBoundsInRoot()
        // 标题栏 56 + 线程上边距 8 之内, 不是停在底部
        assertTrue(line.top < 90.dp, "分隔线应在线程顶部, 实际 ${line.top}")
        onNodeWithText("第 10 条").assertExists()
        onNodeWithText("30 条新消息").assertExists()
    }

    @Test
    fun 未读开头不在本地_右上条点了交给插件_在本地时直接跳() = runDesktopComposeUiTest(W, H) {
        val room = room().apply { unreadAbove = "60+ 条未读" }
        setContent { AioaTheme(Appearance(dark = true)) { ChatRoom(room, handler, "群") } }
        waitForIdle()
        onNodeWithText("60+ 条未读").performClick()
        waitForIdle()
        assertEquals(1, handler.asked)
        room.unreadLine = "m10"
        onNodeWithText("60+ 条未读").performClick()
        waitForIdle()
        assertEquals(1, handler.asked)
        onNodeWithText("60+ 条未读").assertDoesNotExist()
        assertTrue(onNodeWithText(CHAT_NEW_BELOW).getBoundsInRoot().top < 90.dp)
    }

    @Test
    fun 上屏即读_定位前不报_停在未读只报露出来的_贴底报最后一条() = runDesktopComposeUiTest(W, H) {
        val room = room().apply { reads = false; unreadLine = "m10" }
        setContent { AioaTheme(Appearance(dark = true)) { ChatRoom(room, handler, "群") } }
        waitForIdle()
        assertTrue(handler.seen.isEmpty(), "定位前不该报已读: ${handler.seen}")
        room.land("m10")
        room.reads = true
        waitForIdle()
        val n = handler.seen.last().removePrefix("m").toInt()
        // 一屏十来条: 露出来的最新一条在 m10 之后不远, 不是最后的 m40
        assertTrue(n in 10..30, "停在未读时只报看得见的, 实际 m$n")
        onNodeWithText("30 条新消息").performClick()
        waitForIdle()
        assertEquals("m40", handler.seen.last())
    }
}
