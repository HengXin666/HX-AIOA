package com.hengxin.aioa.kit

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.ui.chat.MsgCardView
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import java.io.File
import kotlin.test.Test

// 聚合卡片 (#685) 在群聊里: 云 Agent 一轮回复 (正文, 折叠的操作, 图片与文件) 与正在回复的卡片; 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照; 卡片取协议样例
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private const val THUMB_MAX = 220
private const val FX_DIR = "../../../protocol/fixtures/msg-card"
private const val TEXT_SP = 15
private const val TINT_ALPHA = 0.1f

private class Fx(val title: String, val card: MsgCard)
private val FX: Map<String, Fx> = JSONArray(File("$FX_DIR/cards.json").readText()).let { a ->
    (0 until a.length()).associate { i -> a.getJSONObject(i).let { it.getString("name") to Fx(it.getString("title"), MsgCards.parse(it.getJSONObject("card"))!!) } }
}
// 样例图片: 卡片里的图片地址都指这一张
private val CAT: ImageBitmap = org.jetbrains.skia.Image.makeFromEncoded(File("$FX_DIR/orange-cat.png").readBytes()).toComposeImageBitmap()

private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
private val HARK = Who("hark", "Hark", WhoKind.Agent, Color.Unspecified, role = "云 Agent")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val MSGS = listOf(
    ChatMsg("m1", ME, "@Hark 画一只猫, 顺便查下橘猫的性格", "15:30", divider = "今天 15:30"),
    ChatMsg("m2", HARK, "卡片", "15:31"),
    ChatMsg("m3", LIN, "@Hark 对比一下三家云的价格", "15:33"),
    ChatMsg("m4", HARK, "卡片", "15:34"),
)
private val CARD_OF = mapOf("m2" to "done", "m4" to "going")
// 分段卡片 (#861): 一段对话, 默认只露最新一段
private val CONV_MSGS = listOf(ChatMsg("c1", HARK, "卡片", "15:31", divider = "今天 15:31"))
private val CONV_OF = mapOf("c1" to "conv")
private val SEG_AVATAR = 24.dp

@Composable
private fun Md(text: String, fg: Color) = LiuliText(text, TextStyle(color = fg, fontSize = TEXT_SP.sp), fg, Aioa.colors.accent, fg.copy(alpha = TINT_ALPHA))

// App 里这一格是云 Agent 的 MediaList (图片缩略 + 文件行); 截图照它的排法画, 图片用样例那张
@Composable
private fun Media(list: List<MsgCardMedia>) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    val c = Aioa.colors
    list.filter { it.image }.forEach {
        Image(CAT, it.name, Modifier.widthIn(max = THUMB_MAX.dp).heightIn(max = THUMB_MAX.dp).clip(RoundedCornerShape(HxUi.Radius.md)), contentScale = ContentScale.Fit)
    }
    val files = list.filterNot { it.image }
    if (files.isNotEmpty()) KitRowGroup {
        files.forEach { f ->
            KitRow(f.name ?: "文件", listOfNotNull(f.mime, f.size?.let { "${it / 1024} KB" }).joinToString(" · "), lead = { Icon("file", c.textSecondary, 18.dp) }, end = { Icon("download", c.textSecondary, 16.dp) })
        }
    }
}

@Composable
private fun CardRoom(msgs: List<ChatMsg> = MSGS, cardOf: Map<String, String> = CARD_OF) {
    val room = remember { ChatRoomState(ME) { "15:36" }.apply { msgs.forEach { append(it, animate = false) }; names = true; subtitle = "3 人在线" } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = cardOf[msg.id]?.let { k ->
                { fg: Color ->
                    val fx = FX.getValue(k)
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Md(fx.title, fg)
                        MsgCardView(
                            fx.card, fg, { Md(it, fg) }, { Media(it) },
                            segAvatar = { g -> KitAvatar(g.who ?: "", SEG_AVATAR, fallbackFace(if (g.user) ME else HARK)) },
                            segTime = { "15:3${(it / 60_000 % 10)}" },
                        )
                    }
                }
            }
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 3)
}

@OptIn(ExperimentalTestApi::class)
class MsgCardShotTest {
    private fun shot(dark: Boolean, name: String, conv: Boolean = false, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit = {}) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                if (dark) {
                    AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                        WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { if (conv) CardRoom(CONV_MSGS, CONV_OF) else CardRoom() } }
                    }
                } else {
                    AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { if (conv) CardRoom(CONV_MSGS, CONV_OF) else CardRoom() } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        test()
        mainClock.advanceTimeBy(SETTLE_MS)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    // 暗色点开第一张卡片的操作组, 看到每一步
    @Test fun 聚合卡片_暗色() = shot(true, "10-card-dark") {
        onNodeWithText("3 步操作").performClick()
        onNodeWithText("web_search", substring = true).assertExists()
        onNodeWithText("1 步进行中").assertExists()
    }

    @Test fun 聚合卡片_亮色() = shot(false, "10-card-light") {
        onNodeWithText("橘猫资料.pdf").assertExists()
    }

    // 分段卡片 (#861): 默认只露最新一段, 点 "展开前面 3 条" 看全部 (我那段在最前)
    @Test fun 分段卡片_折叠_暗色() = shot(true, "11-conv-dark", conv = true) {
        onNodeWithText("展开前面 3 条").assertExists()
        onNodeWithText("结论", substring = true).assertExists()
    }

    @Test fun 分段卡片_展开_亮色() = shot(false, "11-conv-light-open", conv = true) {
        onNodeWithText("展开前面 3 条").performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("帮我对比", substring = true).assertExists()
        onNodeWithText("收起").assertExists()
    }
}
