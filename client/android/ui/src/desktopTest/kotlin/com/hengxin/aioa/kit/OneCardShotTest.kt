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
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.chat.OneCardView
import com.hengxin.aioa.ui.chat.OneCards
import com.hengxin.aioa.ui.chat.OneFx
import com.hengxin.aioa.ui.chat.OneMsg
import com.hengxin.aioa.ui.chat.OneRow
import com.hengxin.aioa.ui.chat.TopicCardView
import com.hengxin.aioa.ui.chat.TopicDeltaRow
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertTrue

// #2340 一件事一张卡 的改前 / 改后预览 (同 Web 截图 after-dark-*): 都画样例 resources/onecard/sample.json (群 100008 线上片段, 与 Web model.check 同一份);
// 改前 = 现状逐条 (每个事件一条气泡, 议题卡整张重贴), 改后 = OneCards.rows 排的群流 (锚下一张卡, 议题变化一行)。412 dp 宽 2 倍, 高一些好看全; 暗色铺内置壁纸 + 亮色对照
private const val W = 412
private const val H = 1600
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/onecard"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f

private fun hm(ts: Long) = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ts))
private val ME_ID: String = OneFx.FX.getString("me")

private fun who(m: OneMsg): Who = when {
    m.by == ME_ID -> Who(m.srcId, m.srcName, WhoKind.Me, Color.Unspecified)
    m.srcType == "ctx" -> Who(m.srcId, m.srcName, WhoKind.Agent, Color.Unspecified, role = "云 Agent")
    else -> Who(m.srcId, m.srcName, WhoKind.Person, Color.Unspecified)
}

private fun face(w: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(w.name, size, fallbackFace(w)) }
private val cardFace = @Composable { id: String, name: String, size: Dp -> KitAvatar(name, size, fallbackFace(Who(id, name, WhoKind.Agent, Color.Unspecified))) }

/** 改前: 群流照现状逐条 (同 GroupRoom 逐条时的样子, 议题卡用真 TopicCardView)。 */
@Composable
private fun Before() {
    val rows = OneFx.rows
    val byId = rows.associateBy { "m${it.seq}" }
    val me = Who(ME_ID, "Heng_Xin", WhoKind.Me, Color.Unspecified)
    val room = remember {
        ChatRoomState(me) { hm(OneFx.now) }.apply {
            rows.forEach { m -> append(ChatMsg("m${m.seq}", who(m), m.text, hm(m.ts), bare = m.topic != null, divider = ""), animate = false) }
            names = true
            subtitle = "群流 逐条 (改前)"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who) = face(who)
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = byId[msg.id]?.topic?.let { t ->
                { _: Color -> TopicCardView(t, byId[msg.id]!!.topicEnd, OneFx.now, false, {}, {}, { p, s -> KitAvatar(p.name, s, Face.Person(null)) }) }
            }
        }
    }
    ChatRoom(room, handler, "MuseFlash 开发群")
}

/** 改后: OneCards.rows 排的群流; 锚照常是一条消息, 卡挂在它下面 (ChatRoomHandler.after), 议题变化一行顶替议题卡。 */
@Composable
private fun After() {
    val out = OneFx.out
    val byId = out.associateBy { "m${it.seq}" }
    val me = Who(ME_ID, "Heng_Xin", WhoKind.Me, Color.Unspecified)
    val room = remember {
        ChatRoomState(me) { hm(OneFx.now) }.apply {
            out.forEach { r ->
                val m = when (r) { is OneRow.Card -> r.g.anchor; is OneRow.Plain -> r.m; is OneRow.TopicLine -> r.d.m }
                append(ChatMsg("m${m.seq}", who(m), m.text, hm(m.ts), bare = r is OneRow.TopicLine, divider = ""), animate = false)
            }
            names = true
            subtitle = "群流 一件事一张卡 (改后)"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who) = face(who)
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = (byId[msg.id] as? OneRow.TopicLine)?.let { r -> { _: Color -> TopicDeltaRow(r.d, OneFx.now, {}) } }
            override fun after(msg: ChatMsg): (@Composable () -> Unit)? = (byId[msg.id] as? OneRow.Card)?.let { r ->
                { OneCardView(OneFx.view(r.g.anchor.seq), OneFx.now, cardFace, {}) }
            }
        }
    }
    ChatRoom(room, handler, "MuseFlash 开发群")
}

@OptIn(ExperimentalTestApi::class)
class OneCardShotTest {
    private fun shot(name: String, dark: Boolean, test: DesktopComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    if (dark) {
                        AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                            WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } }
                        }
                    } else {
                        AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            onRoot().captureRoboImage("$OUT/$name.png")
        }

    @Test fun 改前_逐条_暗色() = shot("01-before-dark", dark = true) { Before() }

    // 改后: 过程默认收起, 英文上游原文不出现在屏上
    @Test fun 改后_一件事一张卡_暗色() = shot("02-after-dark", dark = true, test = {
        assertTrue(onAllNodesWithText("过程", substring = false).fetchSemanticsNodes().isNotEmpty(), "卡里有 过程 N 条")
        assertTrue(onAllNodesWithText("gateway did not recover", substring = true).fetchSemanticsNodes().isEmpty(), "上游英文原文不上屏")
    }) { After() }

    @Test fun 改后_一件事一张卡_亮色() = shot("03-after-light", dark = false) { After() }

    @Test fun 行数() {
        assertTrue(OneFx.out.size < OneFx.rows.size)
        assertTrue(OneCards.flowOf(null) == OneCards.FLOW_EVENT)
    }
}
