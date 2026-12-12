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
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ProgressCard
import com.hengxin.aioa.proto.ProgressCards
import com.hengxin.aioa.ui.chat.ProgressCardView
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

// 派活进度卡 (#636) 在群聊里与普通消息并排: 412x915 dp 2 倍, 暗色铺内置壁纸 (同 ChatLiuliShotTest), 亮色对照; 卡片取协议样例
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
// 样例里卡片的时刻是这个时间点, 检查点画成 "2 分钟前"
private const val NOW = 1765500000000L
private const val HARK_FOLD = "在原对话里发这句"

private val CARDS: Map<String, ProgressCard> = JSONArray(File("../../../protocol/fixtures/progress-card/faces.json").readText()).let { a ->
    (0 until a.length()).associate { a.getJSONObject(it).getString("name") to ProgressCards.parse(a.getJSONObject(it).getJSONObject("card"))!! }
}
private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color.Unspecified, role = "Agent")
private val CLAUDE = Who("claude", "Claude Code", WhoKind.Agent, Color.Unspecified, role = "Agent")
private val HARK = Who("hark", "Hark", WhoKind.Agent, Color.Unspecified, role = "Agent")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)

// 消息 id -> 进度卡; 其余是普通消息
private val MSGS = listOf(
    ChatMsg("m1", ME, "@Codex 做 #12 两端都画上", "15:30", divider = "今天 15:30"),
    ChatMsg("m2", CODEX, "进度卡", "15:31"),
    ChatMsg("m3", LIN, "#7 卡住了? 我去看看", "15:33"),
    ChatMsg("m4", CLAUDE, "进度卡", "15:34"),
    ChatMsg("m5", ME, "@Hark 做 #21", "15:35"),
    ChatMsg("m6", HARK, "进度卡", "15:35"),
)
private val CARD_OF = mapOf("m2" to "在做", "m4" to "卡点与检查点不同", "m6" to "群里派给 Hark")

@Composable
private fun ProgressRoom() {
    val room = remember { ChatRoomState(ME) { "15:36" }.apply { MSGS.forEach { append(it, animate = false) }; names = true; subtitle = "5 人在线" } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = CARD_OF[msg.id]?.let { k -> { _: Color -> ProgressCardView(CARDS.getValue(k), NOW) } }
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 5)
}

@OptIn(ExperimentalTestApi::class)
class ProgressCardShotTest {
    private fun shot(dark: Boolean, name: String, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit = {}) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                if (dark) {
                    AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                        WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { ProgressRoom() } }
                    }
                } else {
                    AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { ProgressRoom() } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText(HARK_FOLD).performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        test()
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    @Test fun 进度卡_暗色() = shot(true, "08-progress-dark") {
        onNodeWithText("需要你看").assertExists()
        onNodeWithText(ProgressCards.HARK_ONLY, substring = true).assertExists()
    }

    @Test fun 进度卡_亮色() = shot(false, "08-progress-light")

    @Test fun 样例齐全() = assertEquals(7, CARDS.size)
}
