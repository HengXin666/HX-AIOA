package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.click
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.captureRoboImage
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 手机 412x915 dp, 2 倍出图; 铺内置壁纸, 主色从壁纸取 (同 AppShotsTest 的 v9 场景)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private val CASCADE_AT = listOf(0L, 16L, 80L, 160L, 240L, 320L, 400L, 520L)

private val ME = Who("me", "真白", WhoKind.Me, Color(0xFF9DB4FF))
private val XIAOMAN = Who("xm", "小满", WhoKind.Person, Color(0xFFF9A8D4), role = "群主")
private val AQING = Who("aq", "阿青", WhoKind.Person, Color(0xFF7DD3FC), role = "管理员")
private val LINMU = Who("lm", "林木", WhoKind.Person, Color(0xFFFBBF24))
private val CODEX = Who("codex", "Codex", WhoKind.Agent, Color(0xFFFF6A3D), role = "Agent")
// 头像: 真人与自己用 App 资源里的吉祥物图, Agent 用品牌头像 (brandOf)
private val FACES = mapOf("me" to 2, "xm" to 7, "aq" to 3, "lm" to 8)

private val GROUP = listOf(
    ChatMsg("g1", XIAOMAN, "新版琉璃发布啦", "22:02", divider = "今天 22:02"),
    ChatMsg("g2", XIAOMAN, "换张壁纸试试, 整个界面的颜色会跟着变", "22:02"),
    ChatMsg("g3", AQING, "刚换了张蓝色的, 玻璃质感好舒服", "22:03"),
    ChatMsg("g4", ME, "我也装上了!", "22:04"),
    ChatMsg("g5", ME, "连右键菜单都是磨砂的", "22:04"),
    ChatMsg("g6", LINMU, "今晚 **8 点** 一起过一遍 `v1.2` 的改动", "22:05"),
    ChatMsg("g7", LINMU, "@真白 结论先别说, ||圆角从 14 改到 16|| 就行", "22:05"),
    ChatMsg("g8", CODEX, "@林木 审完了, `Liuli.kt` 里 *两处* 透明度写死了 ~~0.5~~, 应该走令牌。", "22:06"),
    ChatMsg("g9", ME, "收到, 我把截图也带上 @全体成员", "22:07"),
)

// 同 App GroupRoomPage 的 + (#506): 只放发内容的入口; 云 Agent 对话只有文件
private val MORE = listOf(ChatAction("image", "图片") {}, ChatAction("camera", "拍照") {}, ChatAction("folder", "文件") {}, ChatAction("agent", "接入 Agent") {})
private val CA_MORE = listOf(ChatAction("file", "文件") {})

// 同 App GroupRoomParts 与 GroupTopics 的长按菜单: 多选在这里, 不在 + 里; 图标同协议 FN_ICON (#846); 顺序两端同一张表 (#530), 精选与议题收进 更多
private fun msgMenu(m: ChatMsg) = listOfNotNull(
    ChatAction("forward", "转发") {}, ChatAction("star", "收藏") {}, ChatAction("square-check", "多选") {},
    if (m.who.isMe) ChatAction("undo-2", "撤回") {} else null, ChatAction("trash-2", "删除", danger = true) {},
    ChatAction("sparkles", "精选", more = true) {}, ChatAction("topic-new", "拉出议题", more = true) {}, ChatAction("topic-put", "放进议题…", more = true) {},
)

private val DM = listOf(
    ChatMsg("d1", LINMU, "在吗", "21:40", divider = "今天 21:40"),
    ChatMsg("d2", LINMU, "备份脚本我改了一版, 你看下 `backup.sh` 第 **42** 行", "21:40"),
    ChatMsg("d3", ME, "在, 我看看", "21:41"),
    ChatMsg("d4", ME, "改成 *增量* 了? ~~全量~~ 太慢", "21:42"),
    ChatMsg("d5", LINMU, "对, 每晚 ||3 点|| 跑", "21:43"),
)

/** 对照用的第二张壁纸: 亮的暖色底上几团橙黄柔光 (自绘)。 */
internal fun warmWallpaper(w: Int, h: Int): ImageBitmap {
    val img = ImageBitmap(w, h)
    CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, Canvas(img), Size(w.toFloat(), h.toFloat())) {
        drawRect(Color(0xFFF3E2C8))
        listOf(Triple(Offset(w * .2f, h * .2f), w * .9f, Color(0xFFF4A64A)), Triple(Offset(w * .9f, h * .75f), w * .8f, Color(0xFFE8C547))).forEach { (c, r, col) ->
            drawCircle(Brush.radialGradient(listOf(col, col.copy(alpha = 0f)), c, r), r, c)
        }
    }
    return img
}

@Composable
private fun LiuliChatPage(title: String, msgs: List<ChatMsg>, group: Boolean, more: Boolean = false, extras: List<ChatAction> = MORE) {
    val room = remember { ChatRoomState(ME) { "22:08" }.apply { msgs.forEach { append(it, animate = false) }; names = group; subtitle = if (group) "5 人在线" else "在线"; extrasOpen = more } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override val onMention: (() -> Unit)? = if (group) ({}) else null
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, FACES[who.id]?.let { Face.Person(samplePhoto(it)) } ?: fallbackFace(who)) }
            override fun extras() = extras
            override fun actions(msg: ChatMsg) = msgMenu(msg)
        }
    }
    ChatRoom(room, handler, title, count = if (group) 5 else 0)
}

/** 聊天页 v9 第二步 (琉璃气泡): 群聊, 单聊, 点开剧透, 打开会话的级联入场帧。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class ChatLiuliShotTest {
    private fun scene(page: @Composable () -> Unit, warm: Boolean = false, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            val wall = if (warm) warmWallpaper((W * SCALE).toInt(), (H * SCALE).toInt()) else liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
            val palette = liuliPalette(liuliSource(wall))
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = true, liuli = palette)) {
                        WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                    }
                }
            }
            test()
        }

    private fun androidx.compose.ui.test.DesktopComposeUiTest.save(name: String) {
        mainClock.advanceTimeBy(SETTLE_MS)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    private fun androidx.compose.ui.test.DesktopComposeUiTest.spoiler(): SemanticsNodeInteraction = onAllNodesWithTag(SPOILER_TAG, useUnmergedTree = true)[0]

    @Test fun 群聊() = scene({ LiuliChatPage("琉璃 · 设计讨论组", GROUP, true) }) { save("01-chat-group") }

    /** 红线 2: 换一张差异很大的壁纸 (亮, 暖), 气泡与输入区要跟着变。 */
    @Test fun 群聊_暖色亮壁纸() = scene({ LiuliChatPage("琉璃 · 设计讨论组", GROUP, true) }, warm = true) { save("04-chat-group-warm") }

    /** 输入卡 + 从 + 向上弹出的 "更多" 菜单 (layout.css 1440-1560)。 */
    @Test fun 更多菜单() = scene({ LiuliChatPage("琉璃 · 设计讨论组", GROUP, true, more = true) }) { save("05-chat-more") }

    @Test fun 云Agent更多菜单() = scene({ LiuliChatPage("Codex", DM, false, more = true, extras = CA_MORE) }) { save("06-chat-ca-more") }

    /** 多选从消息长按菜单进 (#506)。 */
    @Test fun 消息长按菜单() = scene({ LiuliChatPage("琉璃 · 设计讨论组", GROUP, true) }) {
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("连右键菜单都是磨砂的", substring = true).performTouchInput { longClick() }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("多选").assertExists()
        save("07-chat-msg-menu")
    }

    @Test fun 单聊() = scene({ LiuliChatPage("林木", DM, false) }) { save("02-chat-dm") }

    @Test fun 点开剧透() = scene({ LiuliChatPage("琉璃 · 设计讨论组", GROUP, true) }) {
        mainClock.advanceTimeBy(SETTLE_MS)
        spoiler().assert(hasStateDescription("剧透"))
        spoiler().performTouchInput { click() }
        spoiler().assert(hasStateDescription("剧透已显示"))
        save("03-spoiler-revealed")
    }

    /** 打开会话的级联入场: 用 ImageComposeScene 按虚拟时间逐帧出图 (同 AppShotsTest.motion)。 */
    @Test fun 动效_打开会话级联() {
        val out = File("$OUT/motion/cascade").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliChatPage("琉璃 · 设计讨论组", GROUP, true) } }
                }
            }
        }
        CASCADE_AT.forEach { at -> File(out, "%03d.png".format(at)).writeBytes(scene.render(at * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes) }
        scene.close()
    }

    /** 聊天栏横向拖不动 (#1122): 消息栏往右, 往左拖到一半与松手后, 消息都在原位 (本页没接左滑引用), 拖到一半各出一张图。 */
    @Test fun 横向拖不动() = scene({ LiuliChatPage("琉璃 · 设计讨论组", GROUP, true) }) {
        mainClock.advanceTimeBy(SETTLE_MS)
        val msg = onNodeWithText("换张壁纸试试", substring = true)
        val home = msg.getUnclippedBoundsInRoot()
        msg.performTouchInput { down(center); moveBy(Offset(width * .8f, 0f)); moveBy(Offset(width * .4f, 0f)) }
        mainClock.advanceTimeBy(200)
        onRoot().captureRoboImage("$OUT/08-chat-drag-right.png")
        kotlin.test.assertEquals(home, msg.getUnclippedBoundsInRoot(), "往右拖消息栏不该动")
        msg.performTouchInput { up() }
        mainClock.advanceTimeBy(SETTLE_MS)
        kotlin.test.assertEquals(home, msg.getUnclippedBoundsInRoot(), "松手后在原位")
        msg.performTouchInput { down(center); moveBy(Offset(-width * .8f, 0f)); moveBy(Offset(-width * .4f, 0f)) }
        mainClock.advanceTimeBy(200)
        onRoot().captureRoboImage("$OUT/09-chat-drag-left.png")
        msg.performTouchInput { up() }
        mainClock.advanceTimeBy(SETTLE_MS)
        kotlin.test.assertEquals(home, msg.getUnclippedBoundsInRoot(), "往左拖松手后在原位")
        onRoot().captureRoboImage("$OUT/10-chat-drag-released.png")
    }
}
