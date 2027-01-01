package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.chat.ThreadEntryRow
import com.hengxin.aioa.ui.chat.ThreadRow
import com.hengxin.aioa.ui.chat.Topic
import com.hengxin.aioa.ui.chat.TopicAccept
import com.hengxin.aioa.ui.chat.TopicBarView
import com.hengxin.aioa.ui.chat.TopicCard
import com.hengxin.aioa.ui.chat.TopicDelivery
import com.hengxin.aioa.ui.chat.TopicFace
import com.hengxin.aioa.ui.chat.TopicOwner
import com.hengxin.aioa.ui.chat.TopicPage
import com.hengxin.aioa.ui.chat.TopicPerson
import com.hengxin.aioa.ui.chat.TopicSource
import com.hengxin.aioa.ui.chat.TopicStage
import com.hengxin.aioa.ui.chat.TopicStatus
import com.hengxin.aioa.ui.chat.TopicThreadList
import com.hengxin.aioa.ui.chat.TopicThreadSheet
import com.hengxin.aioa.ui.chat.TopicTrackData
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// 议题线的静画法 (#2534) 按新稿 v5 同一台手机 (390x844 dp, 2 倍) 出图, 假数据照 v5 展板; 状态栏让出 52, 与 HX-UI-KT chatShots 同
private const val W = 390
private const val H = 844
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/still-chat"
private const val SETTLE_MS = 1600L
private const val MIN = 60_000L
private const val NOW = 1767197280000L
private val STATUS = 52.dp
// 新稿线程弹层顶边离状态栏 68; 背后的群聊压暗
private val SHEET_TOP = 68.dp
private const val BEHIND = 0.35f

private val TOPIC = Topic(
    2423, "g1", "议题卡结构化字段", TopicStatus.Open, TopicCard("议题卡上要能看出谁负责、做到哪、怎么算做完、做在哪"),
    at = NOW - 9 * 60 * MIN, last = NOW - 18 * MIN, count = 12,
    track = TopicTrackData(
        state = TopicStage.Doing,
        owner = TopicOwner("ctx:codex", "Codex", NOW + 42 * MIN),
        acceptance = listOf(
            TopicAccept("a1", "两端议题卡显示证据链", "yes", "评审", "PR #2433"),
            TopicAccept("a2", "缺环标红", "unknown"),
            TopicAccept("a3", "对账改读字段，停用【等主人】解析", "no", evidence = "CI：idle-watch 2 条失败"),
        ),
        delivery = listOf(TopicDelivery("pr", "#2433 议题卡结构化字段", "评审中", NOW - 30 * MIN), TopicDelivery("commit", "a41f9c2 协议字段", "已推", NOW - 40 * MIN)),
        source = listOf(TopicSource("g1", 48210, "议题卡上要能看出谁负责、做到哪、怎么算做完、做在哪", "你")),
        lastProgressAt = NOW - 18 * MIN,
    ),
)

private const val GOAL = "安卓议题卡显示 owner、验收、交付，缺环标红"
private val DELEGATE = ThreadRow("t1", "Codex", "Claude Code", "delegate", "working", 2, GOAL, 48221)
private val THREADS = TopicThreadList(listOf(DELEGATE, ThreadRow("t2", "Codex", "Gemini CLI", "review", "resulted", 1, "只读复核协议", 48230)), emptyList())
private val ENTRIES = listOf(
    ThreadEntryRow(1, "request", "Codex", "按交接包做，协议字段见 #2433", NOW - 50 * MIN),
    ThreadEntryRow(2, "ack", "Claude Code", "我理解是：只读字段画证据链，不在端上判定完成", NOW - 48 * MIN),
    ThreadEntryRow(3, "question", "Claude Code", "压缩包算不算交付里的“提交”？", NOW - 40 * MIN),
    ThreadEntryRow(4, "answer", "Codex", "不算，只认 PR、提交、部署、实测四种", NOW - 38 * MIN),
    ThreadEntryRow(5, "progress", "Claude Code", "议题卡头部和验收列表画完，正在写截图测试", NOW - 5 * MIN),
)

private val face: TopicFace = { p: TopicPerson, size: Dp -> KitAvatar(p.name, size, if (p.agent) Face.Agent(brandOf(p.name, p.id)) else Face.Person(null)) }

private val ME = Who("me", "HX", WhoKind.Me, androidx.compose.ui.graphics.Color.Unspecified)
private val CODEX = Who("ctx:codex", "Codex", WhoKind.Agent, androidx.compose.ui.graphics.Color.Unspecified, role = "负责人")

@Composable
private fun Page() = TopicPage(TOPIC, NOW, true, { _, _ -> }, {}, {}, face, null, {}, "", THREADS, { ENTRIES }, {})

/** 群聊 · 议题现场: App 的聊天室, 顶栏下常驻议题条 (聊天室本身仍是 App 的皮)。 */
@Composable
private fun Room() {
    val room = androidx.compose.runtime.remember {
        ChatRoomState(ME) { "21:08" }.apply {
            append(ChatMsg("m1", ME, "议题卡上要能看出谁负责、做到哪、怎么算做完、做在哪", "21:01"), animate = false)
            append(ChatMsg("m2", CODEX, "收到。拆成三条验收：两端显示证据链、缺环标红、对账改读字段。先做协议和服务端。", "21:02"), animate = false)
            append(ChatMsg("m3", CODEX, "协议和服务端好了，PR 已开。等评审和 CI，过了才算完成。", "21:07"), animate = false)
            names = true
            subtitle = "3 人 · 2 个 Agent"
        }
    }
    val handler = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 3, banner = { TopicBarView(TOPIC) {} })
}

@OptIn(ExperimentalTestApi::class)
class TopicStillShotTest {
    private fun shot(name: String, dark: Boolean, still: Boolean = true, test: DesktopComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    AioaTheme(Appearance(dark = dark)) {
                        if (still) StillChat { Box(Modifier.fillMaxSize().background(Aioa.colors.background).padding(top = STATUS)) { content() } }
                        else Box(Modifier.fillMaxSize().background(Aioa.colors.page).padding(top = STATUS)) { content() }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            onRoot().captureRoboImage("$OUT/$name.png")
        }

    private fun room(dark: Boolean) = shot(if (dark) "room-dark" else "room-light", dark, still = false, test = {
        onNodeWithText("#2423").assertExists()
        onNodeWithText("验收 1/3").assertExists()
    }) { Room() }

    private fun topic(dark: Boolean) = shot(if (dark) "topic-dark" else "topic-light", dark, test = {
        onNodeWithText("1 / 3 通过").assertExists()
        onNodeWithText("没做").assertExists()
        onNodeWithText("Codex 负责").assertExists()
    }) { Page() }

    private fun thread(dark: Boolean) = shot(if (dark) "thread-dark" else "thread-light", dark, test = {
        onNodeWithText("Codex → Claude Code").assertExists()
        onNodeWithText("委派 · #2423 · 第 2 轮").assertExists()
    }) {
        Column(Modifier.fillMaxSize().alpha(BEHIND)) { HxConversationHeader("AIOA 开发群") }
        HxRiseSheet(true, {}, top = SHEET_TOP) { TopicThreadSheet(DELEGATE, TOPIC.id, ENTRIES, null) {} }
    }

    @Test fun 群聊议题条_暗色() = room(true)
    @Test fun 群聊议题条_亮色() = room(false)
    @Test fun 议题页证据链_暗色() = topic(true)
    @Test fun 议题页证据链_亮色() = topic(false)
    @Test fun 协作线程弹层_暗色() = thread(true)
    @Test fun 协作线程弹层_亮色() = thread(false)
}
