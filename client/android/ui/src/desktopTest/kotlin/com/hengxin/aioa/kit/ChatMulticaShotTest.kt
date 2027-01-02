package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// 聊天两种排法 (#797, 同 Web): 默认 QQ 琉璃气泡 (#803, 主人要 QQ 那种左右布局, 有群聊氛围); Multica 可选 (头像 28 与 "名字 时间" 一行, 正文不套气泡, 自己的也靠左写名字, 引用一行, @我 淡警示底加左边线)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat-look"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private const val EDITOR_H = 420

private val ME = Who("me", "真白", WhoKind.Me, Color(0xFF9DB4FF))
private val XIAOMAN = Who("xm", "小满", WhoKind.Person, Color(0xFFF9A8D4), role = "群主")
private val AQING = Who("aq", "阿青", WhoKind.Person, Color(0xFF7DD3FC))
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = "Agent")
private val FACES = mapOf("me" to 2, "xm" to 7, "aq" to 3)

// 小满 22:02 连发两条 (只出一次头部), 22:09 再发 (隔 5 分钟以上重出头部); 我连发两条; 阿青回复我; Codex @ 我
private val MSGS = listOf(
    ChatMsg("c1", XIAOMAN, "新版聊天样式合进来了", "22:02", divider = "今天 22:02"),
    ChatMsg("c2", XIAOMAN, "默认是 QQ, 外观里能换成 Multica", "22:03"),
    ChatMsg("c3", ME, "我先在手机上看看", "22:04"),
    ChatMsg("c4", ME, "自己的消息也靠左, 名字写出来了", "22:04"),
    ChatMsg("c5", AQING, "看到了, 引用收成一行挺清爽", "22:05", replyTo = "c4"),
    ChatMsg("c6", CODEX, "@真白 回合卡的过程已收成一行, 点开能看每一步。", "22:06", at = listOf("真白")),
    ChatMsg("c7", XIAOMAN, "那 `KitAgentCard` 的侧色条呢?", "22:09"),
)

@Composable
private fun LookRoom() {
    val room = remember { ChatRoomState(ME) { "22:10" }.apply { MSGS.forEach { append(it, animate = false) }; names = true; subtitle = "3 人在线" } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, FACES[who.id]?.let { Face.Person(samplePhoto(it)) } ?: fallbackFace(who)) }
            override fun actions(msg: ChatMsg) = listOf(ChatAction("forward", "转发") {}, ChatAction("list-checks", "多选") {}, ChatAction("trash-2", "删除", danger = true) {})
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 3)
}

@OptIn(ExperimentalTestApi::class)
class ChatMulticaShotTest {
    private fun shot(name: String, look: ChatLook, dark: Boolean = true, warm: Boolean = false, test: DesktopComposeUiTest.() -> Unit = {}) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            val w = (W * SCALE).toInt()
            val h = (H * SCALE).toInt()
            val wall = if (warm) warmWallpaper(w, h) else liuliDefaultWallpaper(w, h)
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    if (dark) {
                        AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)), chat = look)) {
                            WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LookRoom() } }
                        }
                    } else {
                        AioaTheme(Appearance(dark = false, chat = look)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LookRoom() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            mainClock.advanceTimeBy(SETTLE_MS)
            onRoot().captureRoboImage("$OUT/$name.png")
        }

    // 头部: 小满 22:02 一次, 22:09 再一次; 我的两条只一次 "真白"; 引用一行 "回复 真白: 原文"; 时间写在头部, 不再自动出居中时间
    @Test fun Multica_暗色() = shot("01-multica-dark", ChatLook.Multica) {
        onAllNodesWithText("小满").assertCountEqualsOf(2)
        onAllNodesWithText("真白").assertCountEqualsOf(1)
        onNodeWithText("回复 真白: 自己的消息也靠左, 名字写出来了").assertExists()
        onNodeWithText("22:09").assertExists()
        onNodeWithText("今天 22:02").assertExists()
    }

    @Test fun Multica_暖色亮壁纸() = shot("02-multica-warm", ChatLook.Multica, warm = true)

    @Test fun Multica_亮色() = shot("03-multica-light", ChatLook.Multica, dark = false)

    @Test fun Multica_长按菜单() = shot("04-multica-menu", ChatLook.Multica) {
        onNodeWithText("引用收成一行", substring = true).performTouchInput { longClick() }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("多选").assertExists()
    }

    // QQ 排法 (默认) = 琉璃气泡: 自己的靠右不写名字, 引用块在气泡里 (名字一行 + 摘要一行)
    @Test fun QQ_暗色() = shot("05-qq-dark", ChatLook.Qq) {
        onAllNodesWithText("真白").assertCountEqualsOf(1)
        onNodeWithText("回复 真白: 自己的消息也靠左, 名字写出来了").assertDoesNotExist()
    }

    // 不给排法 (Appearance 默认) 就是 QQ 气泡, 同 Web CHAT_LOOK_DEFAULT
    @Test fun 默认排法是QQ() = shot("06-default-qq", ChatLook.DEFAULT) {
        onAllNodesWithText("真白").assertCountEqualsOf(1)
        onNodeWithText("回复 真白: 自己的消息也靠左, 名字写出来了").assertDoesNotExist()
    }

    // 外观 → 样式 → 聊天样式 分段: QQ 在前, 没选过时选中 QQ
    @Test fun 外观_聊天样式默认QQ() = runDesktopComposeUiTest((W * SCALE).toInt(), (EDITOR_H * SCALE).toInt()) {
        var picked: ChatLook? = null
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = true)) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.page).padding(16.dp)) { AppearanceEditor(Appearance(dark = true)) { picked = it.chat } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("聊天样式").assertExists()
        onRoot().captureRoboImage("$OUT/07-appearance-editor.png")
        onNodeWithText("Multica").performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        assertEquals(ChatLook.Multica, picked)
    }

    @Test fun 排法认存下的值_缺省是QQ() {
        assertEquals(ChatLook.Qq, ChatLook.of(null))
        assertEquals(ChatLook.Qq, ChatLook.of("bubble"))
        assertEquals(ChatLook.Multica, ChatLook.of("multica"))
        assertEquals(ChatLook.Qq, Appearance().chat)
        assertEquals(ChatLook.Still, ChatLook.of("still"))
        assertEquals(listOf("qq", "multica", "still"), ChatLook.entries.map { it.key }, "与 Web CHAT_LOOKS 同值同序 (静 #2571)")
    }

    @Test fun at我_按mentions与全体成员_自己的不算() {
        assertTrue(chatHitsMe(MSGS[5], ME.name))
        assertTrue(chatHitsMe(ChatMsg("x", AQING, "@全体成员 今晚发版", "22:00"), ME.name))
        assertFalse(chatHitsMe(MSGS[6], ME.name))
        assertFalse(chatHitsMe(ChatMsg("y", ME, "@真白 自己提醒自己", "22:00"), ME.name))
    }
}

private fun androidx.compose.ui.test.SemanticsNodeInteractionCollection.assertCountEqualsOf(n: Int) = assertEquals(n, fetchSemanticsNodes().size)
