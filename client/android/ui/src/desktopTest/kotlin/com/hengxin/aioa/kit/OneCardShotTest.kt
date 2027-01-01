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
import kotlin.test.assertFalse
import kotlin.test.assertEquals
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.test.onAllNodesWithTag

// #2340 一件事一张卡 的改前 / 改后预览 (同 Web 截图 after-dark-*): 都画样例 resources/onecard/sample.json (群 100008 线上片段, 与 Web model.check 同一份);
// 改前 = 现状逐条 (每个事件一条气泡, 议题卡整张重贴), 改后 = OneCards.rows 排的群流 (锚下一张卡, 议题变化一行)。412 dp 宽 2 倍, 高一些好看全; 暗色铺内置壁纸 + 亮色对照
private const val W = 412
private const val H = 1600
// 对话整段可见后卡变高: 改后截图拉长, 一屏看到几张卡
private const val H_TALL = 3000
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
// 对话里的人画人头像, Agent 按名字认品牌 (同 App: 人走成员头像, Agent 走解析过的 face)
private val cardFace = @Composable { id: String, name: String, size: Dp -> KitAvatar(name, size, fallbackFace(Who(id, name, if (id.startsWith("ctx:")) WhoKind.Agent else WhoKind.Person, Color.Unspecified))) }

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

/** 改后: OneCards.rows 排的群流; 锚照常是一条消息, 卡挂在它下面 (ChatRoomHandler.after), 议题变化一行顶替议题卡。only 只画这几张锚 (单看一张卡), systemOpen 系统展开。 */
@Composable
private fun After(only: Set<Long>? = null, systemOpen: Boolean = false, view: (Long) -> com.hengxin.aioa.ui.chat.CardView = OneFx::view) {
    val out = OneFx.out.filter { only == null || it.seq in only }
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
                { OneCardView(view(r.g.anchor.seq), OneFx.now, cardFace, {}, onOpenConv = {}, systemOpen = systemOpen) }
            }
        }
    }
    ChatRoom(room, handler, "MuseFlash 开发群")
}

@OptIn(ExperimentalTestApi::class)
class OneCardShotTest {

    private fun shot(name: String, dark: Boolean, test: DesktopComposeUiTest.() -> Unit = {}, h: Int = H, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt()) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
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

    // 改后: 对话默认可见, 系统默认收起, 英文上游原文不上屏, 卡点不再是大块 (等你确认 / 出错 在卡头)
    @Test fun 改后_一件事一张卡_暗色() = shot("02-after-dark", dark = true, test = {
        assertTrue(onAllNodesWithText("系统 ", substring = true).fetchSemanticsNodes().isNotEmpty(), "卡里有 系统 N 条")
        assertTrue(onAllNodesWithText("过程", substring = false).fetchSemanticsNodes().isEmpty(), "没有 过程 N 条 了")
        assertTrue(onAllNodesWithText("卡住了", substring = false).fetchSemanticsNodes().isEmpty(), "没有卡点大块")
        assertTrue(onAllNodesWithText("gateway did not recover", substring = true).fetchSemanticsNodes().isEmpty(), "上游英文原文不上屏")
        assertTrue(onAllNodesWithText("@前端开发-信息流UI核验", substring = false).fetchSemanticsNodes().isNotEmpty(), "Agent 派 Agent 在卡里, 被派的是 @ 胶囊")
        noClamp()
    }, h = H_TALL) { After() }

    @Test fun 改后_一件事一张卡_亮色() = shot("03-after-light", dark = false, h = H_TALL) { After() }

    // 单看 4B 那一回合 (主人补充 + 4B / 总监回复 + 4B 派前端 + 前端回 + 4B 等你确认), 系统展开
    @Test fun 改后_系统展开_暗色() = shot("04-after-dark-system-expanded", dark = true, test = {
        assertTrue(onAllNodesWithText("回到一半断了", substring = true).fetchSemanticsNodes().isNotEmpty(), "系统展开: 投递重试写人话")
        assertTrue(onAllNodesWithText("等你确认", substring = false).fetchSemanticsNodes().isNotEmpty(), "等你确认 是卡头胶囊")
        assertTrue(onAllNodesWithText("前端开发-信息流UI核验", substring = false).fetchSemanticsNodes().size >= 2, "被派的在卡头与对话里都有自己的名字")
        noClamp(min = 6)
    }, h = H_TALL) { After(only = setOf(34416L), systemOpen = true) }

    // #2403 确认中: 4B 的在线状态带 unsure (服务端问网关忙闲问不清, 退避再问), 卡头胶囊 确认中 (提醒色, 呼吸), 在做一行说最迟何时落定 (同 Web ?mock=onecard&unsure=1)
    private val unsureView: (Long) -> com.hengxin.aioa.ui.chat.CardView = { seq ->
        OneFx.withWork(seq, OneFx.typing[0].id, com.hengxin.aioa.proto.CtxWork(com.hengxin.aioa.proto.CtxWork.WORKING, live = OneFx.typing[0].work?.live, turn = com.hengxin.aioa.proto.TurnState.REPLYING, unsure = true))
    }
    private fun DesktopComposeUiTest.unsureShown() {
        assertTrue(onAllNodesWithText("确认中", substring = false).fetchSemanticsNodes().isNotEmpty(), "卡头胶囊 确认中")
        assertTrue(onAllNodesWithText("31 分钟", substring = true).fetchSemanticsNodes().isNotEmpty(), "在做一行说最迟何时落定")
        assertTrue(onAllNodesWithText("已回复", substring = false).fetchSemanticsNodes().none(), "问不清不读成 已回复")
    }

    @Test fun 确认中_暗色() = shot("05-unsure-dark", dark = true, test = { unsureShown() }) { After(only = setOf(34629L), view = unsureView) }

    @Test fun 确认中_亮色() = shot("06-unsure-light", dark = false, test = { unsureShown() }) { After(only = setOf(34629L), view = unsureView) }

    /** 对话气泡的正文不折不截 (主人: 普通聊天内容不许折叠): 每个气泡没有溢出、没有省略号。 */
    private fun DesktopComposeUiTest.noClamp(min: Int = 1) {
        val nodes = onAllNodesWithTag(com.hengxin.aioa.ui.chat.ONE_CARD_BUBBLE_TAG, useUnmergedTree = true).fetchSemanticsNodes()
        assertTrue(nodes.size >= min, "画出了对话气泡 (${nodes.size})")
        nodes.forEach { n ->
            val out = ArrayList<TextLayoutResult>()
            n.config[SemanticsActions.GetTextLayoutResult].action?.invoke(out)
            val r = out.single()
            assertFalse(r.hasVisualOverflow, "气泡正文没有溢出 / 截断: ${r.layoutInput.text.take(20)}")
            assertTrue((0 until r.lineCount).none { r.isLineEllipsized(it) }, "气泡正文没有省略号")
            assertEquals(Int.MAX_VALUE, r.layoutInput.maxLines, "气泡不设行数上限")
        }
    }

    @Test fun 行数() {
        assertTrue(OneFx.out.size < OneFx.rows.size)
        assertTrue(OneCards.flowOf(null, com.hengxin.hxui.ChatLook.Qq) == OneCards.FLOW_CARD)
    }
}
