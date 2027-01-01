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
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onFirst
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
import com.hengxin.aioa.ui.chat.MsgCardView
import com.hengxin.aioa.ui.chat.WorkPillRow
import com.hengxin.aioa.ui.chat.StillSheet
import com.hengxin.aioa.ui.chat.WorkSheet
import com.hengxin.aioa.proto.AgentWork
import com.hengxin.aioa.proto.FaceTag
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardFace
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCardStep
import androidx.compose.ui.graphics.Color
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// 议题线与群聊的静画法 (#2534 #2559) 按新稿 v5 同一台手机 (390x844 dp, 2 倍) 出图, 假数据照 v5 展板; 状态栏让出 52, 与 HX-UI-KT chatShots 同
private const val W = 390
private const val H = 844
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/still-chat"
private const val SETTLE_MS = 1600L
private const val MIN = 60_000L
private const val NOW = 1767197280000L
private val STATUS = 52.dp
// 底部手势条让出 22 (新稿输入胶囊离屏幕底 30, 胶囊自己留 8)
private val NAV = 22.dp
// 背后的群聊压暗 (线程弹层顶边离状态栏 SheetMetrics.THREAD_TOP = 68, 同新稿)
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
// 交接包: 验收 2 条, 只改 client/android, 上限 6 轮, 今天 03:00 前 (东八区)
private val ZONE = java.util.TimeZone.getTimeZone("Asia/Shanghai")
private const val DUE = 1767207600000L
private val DELEGATE = ThreadRow("t1", "Codex", "Claude Code", "delegate", "working", 2, GOAL, 48221, accept = 2, constraints = listOf("只改 client/android"), turns = 6, until = DUE)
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

// 群聊里的两个回合 (桥接回合卡, 同 App 的 GroupBody → MsgCardView): 一个还在跑 (第 3 步，共 5 步), 一个已落定
private val STEPS = listOf(
    MsgCardStep("读议题与协议", "done"), MsgCardStep("改协议字段", "done"), MsgCardStep("在跑服务端测试", "running"), MsgCardStep("开 PR", "todo"), MsgCardStep("等 CI", "todo"),
)
private val GOING = MsgCard(
    "working", listOf(MsgCardPart.Steps(STEPS), MsgCardPart.Md("收到。拆成三条验收：两端显示证据链、缺环标红、对账改读字段。先做协议和服务端。")),
    MsgCardFace("回合", "工作中", "info", 1, "在跑服务端测试", emptyList(), at = NOW - 7 * MIN),
)
private val DONE = MsgCard(
    "done", listOf(MsgCardPart.Steps(STEPS.map { it.copy(status = "done") }), MsgCardPart.Md("协议和服务端好了，PR 已开。等评审和 CI，过了才算完成。")),
    MsgCardFace("回合", "回合落定", "success", 2, null, listOf("PR" to "#2433 评审中", "CI" to "2/3"), at = NOW - 2 * MIN),
)
private val TURNS = mapOf("m2" to GOING, "m3" to DONE)

/** 群聊 · 议题现场 (#2559): App 的聊天室整页套静皮, 消息行走静排法; 顶栏下常驻议题条, Agent 的回合不套气泡, 步骤一行, 此刻在做一行。 */
@Composable
private fun Room() {
    val room = androidx.compose.runtime.remember {
        ChatRoomState(ME) { "21:08" }.apply {
            append(ChatMsg("m1", ME, "议题卡上要能看出谁负责、做到哪、怎么算做完、做在哪", "21:01"), animate = false)
            append(ChatMsg("m2", CODEX, "", "21:02"), animate = false)
            append(ChatMsg("m3", CODEX.copy(role = null), "", "21:07"), animate = false)
            names = true
            subtitle = "3 人 · 2 个 Agent"
            // 同 App GroupRoomPage 群里的占位字
            hint = "发消息, 输入 @ 叫人或 Agent"
        }
    }
    val handler = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override val onMention: (() -> Unit) get() = {}
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
        override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = TURNS[msg.id]?.let { card ->
            { fg: Color -> MsgCardView(card, fg, { HxAnswerText(it) }, {}, now = NOW) }
        }
    }
    StillChat(room = true) { ChatRoom(room, handler, "AIOA 开发群", banner = { TopicBarView(TOPIC) {} }) }
}

// 在干活: 三个 Agent, 两个工作中, 一个卡在等你
private val WORKERS = listOf(
    WorkPillRow("ctx:codex", "Codex", "Codex: 画胶囊弹层", AgentWork("#789 安卓窗口只给定时巡群任务", "working", FaceTag("工作中", "info"), "", NOW - MIN, issue = 789, step = "第 4/6 步 · 画胶囊弹层", fill = 0.66f), true),
    WorkPillRow("ctx:claude", "Claude Code", "Claude Code: 等你定", AgentWork("#775 群文件按类型分组", "blocked", FaceTag("需要你看", "warning"), "", NOW - 3 * MIN, issue = 775, step = "第 3/4 步 · 分组规则", fill = 0.75f, note = "等你定压缩包算不算文档"), false),
    WorkPillRow("ctx:hark", "Hark", "Hark: 读 issue 与评论", AgentWork("#820 读 issue 与评论", "working", FaceTag("工作中", "info"), "", NOW - MIN, issue = 820, step = "第 1/3 步 · 读 issue 与评论", fill = 0.33f), true),
)

@OptIn(ExperimentalTestApi::class)
class TopicStillShotTest {
    // inset 为假时内容铺满整窗 (弹层的遮罩要盖住状态栏那 52), 由内容自己让出状态栏
    private fun shot(name: String, dark: Boolean, inset: Boolean = true, bottom: Dp = 0.dp, test: DesktopComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    AioaTheme(Appearance(dark = dark)) {
                        StillChat { Box(Modifier.fillMaxSize().background(Aioa.colors.background).padding(top = if (inset) STATUS else 0.dp, bottom = bottom)) { content() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            // 升起弹层是 KitOverlay Rise 的窗口层 (第二个根); 截图取整张画面, 按第一个根 (整窗) 裁
            onAllNodes(isRoot()).onFirst().captureRoboImage("$OUT/$name.png")
        }

    private fun room(dark: Boolean) = shot(if (dark) "room-dark" else "room-light", dark, bottom = NAV, test = {
        onNodeWithText("#2423").assertExists()
        onNodeWithText("验收 1/3").assertExists()
        onNodeWithText("在跑服务端测试").assertExists()
        onNodeWithText("第 3 步，共 5 步").assertExists()
        onNodeWithText("5 步操作").assertExists()
    }) { Room() }

    private fun topic(dark: Boolean) = shot(if (dark) "topic-dark" else "topic-light", dark, test = {
        onNodeWithText("1 / 3 通过").assertExists()
        onNodeWithText("没做").assertExists()
        onNodeWithText("Codex 负责").assertExists()
    }) { Page() }

    private fun thread(dark: Boolean) {
        val was = java.util.TimeZone.getDefault()
        java.util.TimeZone.setDefault(ZONE)
        try {
            shot(if (dark) "thread-dark" else "thread-light", dark, inset = false, test = {
                onNodeWithText("Codex → Claude Code").assertExists()
                onNodeWithText("委派 · #2423 · 第 2 轮，上限 6 轮").assertExists()
                onNodeWithText("验收 2 条").assertExists()
                onNodeWithText("今天 03:00 前").assertExists()
                onNodeWithText("打开议题").assertExists()
                onNodeWithText("升级给我").assertExists()
            }) {
                Column(Modifier.fillMaxSize().padding(top = STATUS).alpha(BEHIND)) { HxConversationHeader("AIOA 开发群") }
                // 同 App: 弹层就开在议题页上, 线程还在做, 两个按钮都出 (升级给我 #2567); 就是 App 的 StillSheet (KitOverlay Rise),
                // 桌面窗口没有状态栏 inset, 顶边按 STATUS + 68 给, 同真机 状态栏 + 68
                StillSheet(true, {}, top = STATUS + SheetMetrics.THREAD_TOP) { TopicThreadSheet(DELEGATE, TOPIC.id, ENTRIES, null, NOW, onOpenTopic = {}, onEscalate = {}) {} }
            }
        } finally {
            java.util.TimeZone.setDefault(was)
        }
    }

    private fun work(dark: Boolean) = shot(if (dark) "work-dark" else "work-light", dark, inset = false, test = {
        onNodeWithText("在干活").assertExists()
        onNodeWithText("需要你看").assertExists()
    }) {
        Column(Modifier.fillMaxSize().padding(top = STATUS).alpha(BEHIND)) { HxConversationHeader("HX-AIOA 开发", sub = "4 人在线") }
        WorkSheet(true, WORKERS, {}, {})
    }

    @Test fun 群聊议题条_暗色() = room(true)
    @Test fun 群聊议题条_亮色() = room(false)
    @Test fun 议题页证据链_暗色() = topic(true)
    @Test fun 议题页证据链_亮色() = topic(false)
    @Test fun 协作线程弹层_暗色() = thread(true)
    @Test fun 协作线程弹层_亮色() = thread(false)
    @Test fun 在干活弹层_暗色() = work(true)
    @Test fun 在干活弹层_亮色() = work(false)
}
