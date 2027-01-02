package com.hengxin.aioa.kit

import com.hengxin.aioa.proto.FaceTag
import com.hengxin.aioa.proto.AgentWork
import com.hengxin.aioa.ui.chat.WorkSheet
import com.hengxin.aioa.ui.chat.WorkHeadLink
import com.hengxin.aioa.ui.chat.WorkPillRow
import kotlin.test.assertTrue
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.V1Decode
import com.hengxin.aioa.proto.toMsg
import com.hengxin.aioa.ui.chat.*
import com.hengxin.aioa.ui.settings.ThemeInput
import com.hengxin.aioa.ui.settings.withTheme
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import org.json.JSONObject
import kotlin.test.Test

// 群聊与议题页对新稿 v5 (#2584): 消息写成服务端 Envelope, 走 App 真管线 V1Decode -> toMsg -> GroupRoom.sync, 由真 ChatRoom / StillChat / MarkdownText / MsgCardView / TopicPanelView 画;
// 主题与本地量同 MainActivity 对没存过外观的新用户, 页面的件同 GroupRoomPage / TopicRoomPage 在静下给的 (那两页绑着 ChatModel, 桌面起不来, 只有这层接线照抄)。
// 同一台手机 390x844 dp 2 倍, 状态栏 52 手势条 22; 桌面没有状态栏 inset, 升起的弹层比真机高 52
private const val W = 390
private const val H = 844
private const val PROD_H = 2600
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/still-chat"
private const val SETTLE_MS = 2400L
private const val MIN = 60_000L
private const val NOW = 1767197280000L
private val STATUS = 52.dp
private val NAV = 22.dp
private const val G = "g1"
private const val GROUP = "AIOA 开发群"

/** MainActivity.setContent 对新用户: AppearancePrefs() -> resolve() (安卓只有深色, 聊天样式静) -> AioaTheme + 根上的本地量 + AioaMaterial + 页底色。 */
@Composable
private fun AppRoot(dark: Boolean = true, content: @Composable () -> Unit) {
    val appearance = Appearance(dark = dark, accent = null, radius = AIOA_RADIUS, compact = false, chat = ChatLook.Still, hxLook = HxLook.decode(null))
        .withTheme(ThemeInput(null, null, emptyMap()))
    AioaTheme(appearance) {
        CompositionLocalProvider(
            LocalReduceMotion provides false,
            LocalTopicRefLook provides TopicRefLook.of(null),
            LocalTopicRefBody provides TopicRefBody.of(null),
            LocalTurnLayout provides TurnLayout.of(null),
            LocalChatFlow provides OneCards.flowOf(null, appearance.chat),
            LocalExtLinkPrefs provides ExtLinkPrefs(ExtLinkLook.of(null), true, true, true),
        ) {
            WallpaperHost(null) {
                com.hengxin.aioa.ui.AioaMaterial(appearance.dark) {
                    Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() }
                }
            }
        }
    }
}

// ---------- 数据: v5 展板同一份内容, 写成服务端的 Envelope ----------

private fun src(id: String, name: String, type: String, kind: String? = null, mode: String? = null) =
    JSONObject().put("id", id).put("name", name).put("type", type).apply { kind?.let { put("kind", it) }; mode?.let { put("mode", it) } }

private fun env(seq: Long, ts: Long, s: JSONObject, data: JSONObject, mentions: List<String> = emptyList(), by: String? = null) =
    JSONObject().put("id", "e_$seq").put("seq", seq).put("ts", ts).put("kind", "event").put("channel", G).put("priority", "happening")
        .put("source", s).put("data", data).put("mentions", JSONArray(mentions)).apply { by?.let { put("by", it) } }

private val ME_SRC = src("user:u1", "HX", "user")
private val ZHOU_SRC = src("user:u2", "老周", "user")
private val CODEX_SRC = src("ctx:codex", "Codex", "ctx", "local", "bridge")
private val CLAUDE_SRC = src("ctx:claude", "Claude Code", "ctx", "local", "bridge")

private fun step(n: String, s: String) = JSONObject().put("name", n).put("status", s)
private fun md(t: String) = JSONObject().put("type", "markdown").put("text", t)

private const val ASK = "议题卡上要能看出谁负责、做到哪、怎么算做完、做在哪"
private const val GOING_TEXT = "收到。拆成三条验收：两端显示证据链、缺环标红、对账改读字段。先做协议和服务端。"
private const val DONE_TEXT = "协议和服务端好了，PR 已开。等评审和 CI，过了才算完成。"
private const val ASK_SEQ = 100L
// 东八区 1 月 1 日 00:01, 整段对话在同一天 (同 v5 展板)
private const val ASK_AT = NOW - 7 * MIN

private fun stepsPart(done: Int) = JSONObject().put("type", "steps").put("steps", JSONArray(listOf(
    step("读议题与协议", "done"), step("改协议字段", "done"),
    step("在跑服务端测试", if (done >= 3) "done" else "running"), step("开 PR", if (done >= 4) "done" else "todo"), step("等 CI", if (done >= 5) "done" else "todo"),
)))

/** v5 群聊: 我 @Codex 问一句, Codex 一个回合在跑 (第 3 步), 再一个回合落定 (PR 评审中, CI 2/3)。 */
private fun v5Room(): List<JSONObject> {
    val going = JSONObject().put("state", "going").put("parts", JSONArray(listOf(stepsPart(2), md(GOING_TEXT))))
        .put("face", JSONObject().put("title", ASK).put("state", JSONObject().put("label", "工作中").put("tone", "info")).put("series", 1).put("live", "在跑服务端测试").put("at", ASK_AT + MIN).put("upd", NOW - 5 * MIN).put("src", ASK_SEQ))
    val done = JSONObject().put("state", "done").put("parts", JSONArray(listOf(stepsPart(5), md(DONE_TEXT))))
        .put("face", JSONObject().put("title", ASK).put("state", JSONObject().put("label", "回合落定").put("tone", "success")).put("series", 2).put("at", NOW - 4 * MIN).put("end", NOW - 2 * MIN).put("upd", NOW - 2 * MIN).put("src", ASK_SEQ)
            .put("facts", JSONArray(listOf(JSONObject().put("label", "PR").put("value", "#2433 评审中"), JSONObject().put("label", "CI").put("value", "2/3")))))
    return listOf(
        env(ASK_SEQ, ASK_AT, ME_SRC, JSONObject().put("title", ASK).put("severity", "normal"), listOf("ctx:codex"), by = "u1"),
        env(101, ASK_AT + MIN, CODEX_SRC, JSONObject().put("title", GOING_TEXT).put("severity", "normal").put("summary", GOING_TEXT).put("card", going)),
        env(102, NOW - 2 * MIN, CODEX_SRC, JSONObject().put("title", DONE_TEXT).put("severity", "normal").put("summary", DONE_TEXT).put("card", done)),
    )
}

/** 再加别人的气泡与 Agent 纯文字回答。 */
private fun mixedRoom(): List<JSONObject> = v5Room() + listOf(
    env(103, NOW - MIN, ZHOU_SRC, JSONObject().put("title", "缺环标红这条我来验，安卓那边截图发我一下").put("severity", "normal"), by = "u2"),
    env(104, NOW - 30_000, CLAUDE_SRC, JSONObject().put("title", "好，截图测试写完就贴到议题里。").put("severity", "normal").put("summary", "好，截图测试写完就贴到议题里。")),
)

private fun msgsOf(list: List<JSONObject>): List<ServerFrame.Msg> = list.map { V1Decode.envelope(it).toMsg() }

private val TOPIC = Topic(
    2423, G, "议题卡结构化字段", TopicStatus.Open, TopicCard(ASK),
    at = ASK_AT, last = NOW - 18 * MIN, count = 12,
    track = TopicTrackData(
        state = TopicStage.Doing,
        owner = TopicOwner("ctx:codex", "Codex", NOW + 42 * MIN),
        acceptance = listOf(
            TopicAccept("a1", "两端议题卡显示证据链", "yes", "评审", "PR #2433"),
            TopicAccept("a2", "缺环标红", "unknown"),
            TopicAccept("a3", "对账改读字段，停用【等主人】解析", "no", evidence = "CI：idle-watch 2 条失败"),
        ),
        delivery = listOf(TopicDelivery("pr", "#2433 议题卡结构化字段", "评审中", NOW - 30 * MIN), TopicDelivery("commit", "a41f9c2 协议字段", "已推", NOW - 40 * MIN)),
        source = listOf(TopicSource(G, ASK_SEQ, ASK, "你")),
        lastProgressAt = NOW - 18 * MIN,
        budget = TopicBudget(20, 7),
    ),
)
private val WORKING = listOf(
    WorkPillRow("ctx:codex", "Codex", "Codex: 写截图测试", AgentWork("#2423 议题卡结构化字段", "working", FaceTag("工作中", "info"), "", NOW - MIN, issue = 2423, step = "第 3/5 步 · 写截图测试", fill = 0.6f), true),
    WorkPillRow("ctx:claude", "Claude Code", "Claude Code: 画验收列表", AgentWork("#2423 议题卡结构化字段", "working", FaceTag("工作中", "info"), "", NOW - 2 * MIN, issue = 2423, step = "第 2/3 步 · 画验收列表", fill = 0.66f), true),
)

private const val GOAL = "安卓议题卡显示 owner、验收、交付，缺环标红"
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

private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)

// GroupTopics.topicFace: 人按账号, Agent 按来源
private val TOPIC_FACE: TopicFace = { p: TopicPerson, size: Dp -> SenderFace(if (p.agent || ':' in p.id) p.id else "user:" + p.id, p.name, size, agent = p.agent) }

/** GroupRoomParts.GroupBody 的正文分支 (回合卡 / 纯文字), 字色同 GroupBody; 转发, 文件, HTML, 信息流这里走不到。 */
@Composable
private fun Body(m: ServerFrame.Msg, fg: Color, atNames: List<String>) {
    val c = Aioa.colors
    val md = MdColors(fg, fg.copy(alpha = 0.65f), if (m.mine && LocalChatLook.current != ChatLook.Multica) fg else c.accent, fg.copy(alpha = 0.1f), atNames)
    val card = cardOf(m)?.takeIf { it.parts.isNotEmpty() || it.face != null }
    val topic = topicOf(m)
    when {
        // 议题管家 的议题变化 (GroupBody 同一分支): 静下是一行议题条, 别的样式是整张议题卡
        topic != null -> if (LocalStillRoom.current) TopicEventView(topic.first) {} else TopicCardView(topic.first, topic.second, NOW, false, {}, {}, TOPIC_FACE)
        card != null -> androidx.compose.foundation.layout.Column(verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(4.dp)) {
            if (card.face == null) MarkdownText(m.text.substringBefore('\n'), md)
            MsgCardView(card, fg, { MarkdownText(it, md) }, {}, segAvatar = {}, insAvatar = { _, _ -> }, now = NOW)
        }
        else -> MarkdownText(m.text, md)
    }
}

/** GroupHandler 里管画法的几项 (content, avatar); 逐条群流没有卡下的内容。 */
private class StillRoomHandler(val gr: GroupRoom, val atNames: List<String>) : ChatRoomHandler {
    override suspend fun send(msg: ChatMsg) = true
    override fun actionable(msg: ChatMsg): Boolean = msg.id !in gr.live
    override fun inThread(msg: ChatMsg): Boolean = gr.threadMsgs.containsKey(msg.id)
    override fun threadGap(msg: ChatMsg): Boolean = gr.threadMsgs[msg.id] == true
    override fun turnLink(msg: ChatMsg): Boolean = gr.turnLink.containsKey(msg.id)
    override fun avatar(who: Who): (@Composable (Dp) -> Unit) =
        if (who.isMe) { size: Dp -> KitAvatar(who.name, size, Face.Person(null)) }
        else { size: Dp -> SenderFace(who.id, who.name, size, agent = who.kind == WhoKind.Agent) }
    override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? {
        val m = gr.source[msg.id] ?: gr.live[msg.id] ?: return null
        return { fg: Color -> Body(m, fg, atNames) }
    }
}

/** GroupRoomPage 在静下: 整页 StillChat(room), 顶上只有议题条, 没有在读名单, 议题胶囊, 工作中胶囊; 提示 发消息; 时间分隔按静规则。 */
@Composable
private fun GroupRoomStill(envs: List<JSONObject>, working: List<WorkPillRow> = emptyList()) {
    val flow = LocalChatFlow.current
    val still = LocalChatLook.current == ChatLook.Still
    var sheet by remember { mutableStateOf(false) }
    val gr = remember { GroupRoom(ChatRoomState(ME) { "21:08" }.apply { reads = false }) }
    val look = remember { GroupLook(emptyMap(), emptySet(), emptyMap()) { Color.Gray } }
    remember(flow) { gr.sync(msgsOf(envs), emptyList(), ME, look, NOW, layout = TurnLayout.of(null), flow = flow, still = still); 0 }
    gr.room.subtitle = "3 人 · 2 个 Agent"
    gr.room.hint = "发消息"
    gr.room.names = true
    gr.room.badge = 0
    StillChat(room = true, on = still) {
        ChatRoom(
            gr.room, StillRoomHandler(gr, listOf("Codex", "Claude Code")), GROUP, banner = { TopicBarView(TOPIC) {} },
            // 同 GroupRoomPage: 静下在干活的入口在页头副行 (#2584)
            subLead = if (working.isEmpty()) null else ({ WorkHeadLink(working) { sheet = true } }),
        )
    }
    WorkSheet(sheet, working, null, { sheet = false })
}

/** TopicRoomPage 在静下: StillChat(room) 里的议题聊天, 副行只写群名, 顶上议题条点开长成议题页; 提示 发到 #编号; 结议题 是页头的淡按钮。 */
@Composable
private fun TopicRoomStill() {
    var panelOpen by remember { mutableStateOf(false) }
    val gr = remember { GroupRoom(ChatRoomState(ME) { "21:08" }) }
    val look = remember { GroupLook(emptyMap(), emptySet(), emptyMap(), TOPIC.track.owner?.id) { Color.Gray } }
    val msgs = remember { msgsOf(v5Room()) }
    remember { gr.sync(msgs, emptyList(), ME, look, NOW, stream = false, still = true); 0 }
    gr.room.hint = Topics.sendHint(TOPIC)
    gr.room.subtitle = GROUP
    StillChat(room = true) {
        ChatRoom(
            gr.room, StillRoomHandler(gr, listOf("Codex")), TOPIC.title,
            banner = {
                TopicPanelView(
                    TOPIC, panelOpen, { panelOpen = !panelOpen }, true, { _, _ -> }, {}, {}, TOPIC_FACE, emptyList(), NOW, {},
                    people = "HX, Codex", threads = THREADS, loadThread = { ENTRIES }, escalateThread = {},
                    group = GROUP, atOf = { seq -> msgs.firstOrNull { it.seq == seq }?.ts }, onReassign = {},
                )
            },
            actions = { HxButton("结议题", {}, Modifier.padding(end = 4.dp), variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm) },
        )
    }
}

/**
 * 静的群聊与议题页对 v5 (#2584): 原来这里是手搭的复刻 (自己拼 ChatMsg, 不走群流, 不用 App 主题), 现在走真管线:
 * 服务端 Envelope -> V1Decode -> GroupRoom.sync -> 真页面组合件, App 根的主题与新用户默认; 出图在 still-chat/, 与 v5 板并排比。
 */
@OptIn(ExperimentalTestApi::class)
class TopicStillShotTest {
    init { java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Asia/Shanghai")) }

    private fun shot(name: String, dark: Boolean = true, h: Int = H, test: DesktopComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AppRoot(dark) { Box(Modifier.fillMaxSize().padding(top = STATUS, bottom = NAV)) { content() } }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            mainClock.advanceTimeBy(SETTLE_MS)
            onAllNodes(isRoot()).onFirst().captureRoboImage("$OUT/$name.png")
        }

    @Test fun 群聊议题现场() = shot("room-dark") { GroupRoomStill(v5Room()) }

    @Test fun 群聊逐条回合() = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent { AppRoot { GroupRoomStill(v5Room()) } }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText(GOING_TEXT).assertExists()
        onNodeWithText("第 3 步，共 5 步").assertExists()
        onNodeWithText("#2433").assertExists()
        onNodeWithText("评审中").assertExists()
        onNodeWithText("2/3").assertExists()
        onNodeWithText("回合落定 · 待验收").assertExists()
        onAllNodesWithText("Codex", substring = true).assertCountEquals(2)
        onNodeWithText("发消息").assertExists()
        onAllNodesWithText("5 步操作").assertCountEquals(0)
        onAllNodesWithText("一件事", substring = true).assertCountEquals(0)
        onAllNodesWithText("在读", substring = true).assertCountEquals(0)
        onAllNodesWithText("议题 1").assertCountEquals(0)
        onAllNodesWithText("Agent 工作中", substring = true).assertCountEquals(0)
        onAllNodesWithText("00:01").assertCountEquals(0)
        onAllNodesWithText("00:06").assertCountEquals(0)
    }

    // 静去掉了工作中胶囊, 在干活从页头副行进 (#2584)
    @Test fun 群聊在干活入口() = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent { AppRoot { GroupRoomStill(v5Room(), WORKING) } }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("2 个 Agent 工作中").performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("在干活").assertExists()
        onNodeWithText("2 个").assertExists()
    }

    @Test fun 群聊混排() = shot("room-mixed-dark") { GroupRoomStill(mixedRoom()) }

    // 线上消息样本 (群 100008: 议题管家 的议题变化, 云 Agent 回执, 主人中途补充): 主人手机上每天看到的就是这种, v5 展板没画
    private fun prodRoom(): List<JSONObject> {
        val arr = JSONObject(javaClass.getResource("/onecard/sample.json")!!.readText()).getJSONArray("messages")
        return (0 until arr.length()).map { arr.getJSONObject(it) }.filter { it.has("seq") }
    }
    private fun asMe(block: () -> Unit) {
        val me = com.hengxin.aioa.data.Me.uid
        com.hengxin.aioa.data.Me.uid = JSONObject(javaClass.getResource("/onecard/sample.json")!!.readText()).getString("me")
        try { block() } finally { com.hengxin.aioa.data.Me.uid = me }
    }
    private val prodChecks: DesktopComposeUiTest.() -> Unit = {
        // 议题变化是一行议题条 (#编号 标题 状态), 不是旧议题卡
        onNodeWithText("#34257").assertExists()
        onAllNodesWithText("#34479").assertCountEquals(1)
        onAllNodesWithText("进入议题", substring = true).assertCountEquals(0)
        onAllNodesWithText("看过程", substring = true).assertCountEquals(0)
        onAllNodesWithText("目标:", substring = true).assertCountEquals(0)
        onAllNodesWithText("结论:", substring = true).assertCountEquals(0)
        // 数量是一个值, 单位贴着数: "用时 2 分 52 秒", "文字 1 段"
        onNodeWithText("2 分 52 秒").assertExists()
        assertTrue(onAllNodesWithText("1 段", useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        onAllNodesWithText("秒", useUnmergedTree = true).assertCountEquals(0)
        onAllNodesWithText("段", useUnmergedTree = true).assertCountEquals(0)
        onAllNodesWithText("2 分 52", useUnmergedTree = true).assertCountEquals(0)
        // 补充: 头行 名字 补充 时间, 原话一颗自己的胶囊
        onAllNodesWithText("补充", useUnmergedTree = true).assertCountEquals(1)
        onNodeWithText("包括功能").assertExists()
        // 名字后只写 负责人, 不写 Agent 种类
        onAllNodesWithText("云 Agent", substring = true).assertCountEquals(0)
        onAllNodesWithText("本地 Agent", substring = true).assertCountEquals(0)
    }
    // 高屏一次排下整段样本 (懒列表只排看得见的), 断言看得到每一条
    @Test fun 群聊线上消息() = asMe { shot("prod-dark", h = PROD_H, test = prodChecks) { GroupRoomStill(prodRoom()) } }
    @Test fun 群聊线上消息_亮色() = asMe { shot("prod-light", dark = false, h = PROD_H, test = prodChecks) { GroupRoomStill(prodRoom()) } }

    // 议题的负责人名字后写 负责人 (#2584, 同 v5)
    @Test fun 议题室() = shot("topic-room-dark", test = {
        onNodeWithText("发到 #2423").assertExists()
        assertTrue(onAllNodesWithText("Codex  负责人", substring = true).fetchSemanticsNodes().isNotEmpty())
    }) { TopicRoomStill() }

    @Test fun 议题页证据链() = shot("topic-dark", test = {
        onAllNodesWithText("#2423").onFirst().performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("AIOA 开发群 · 开于 1 月 1 日 00:01").assertExists()
        onNodeWithText("换人").assertExists()
        onNodeWithText("你 · 1 月 1 日 00:01").assertExists()
        onNodeWithText("2 条线程 · 轮数 7 / 20").assertExists()
        onAllNodesWithText("卡片").assertCountEquals(0)
    }) { TopicRoomStill() }

    @Test fun 协作线程弹层() = shot("thread-dark", test = {
        onAllNodesWithText("#2423").onFirst().performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onAllNodesWithText("Claude Code", substring = true).onFirst().performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("Codex → Claude Code").assertExists()
    }) { TopicRoomStill() }

    // 亮色 (#2585 起 App 明暗跟随系统): 同一份内容, 对 v5 的 -light 板
    @Test fun 群聊议题现场_亮色() = shot("room-light", dark = false) { GroupRoomStill(v5Room()) }
    @Test fun 议题室_亮色() = shot("topic-room-light", dark = false) { TopicRoomStill() }
    @Test fun 议题页证据链_亮色() = shot("topic-light", dark = false, test = {
        onAllNodesWithText("#2423").onFirst().performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
    }) { TopicRoomStill() }
    @Test fun 协作线程弹层_亮色() = shot("thread-light", dark = false, test = {
        onAllNodesWithText("#2423").onFirst().performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onAllNodesWithText("Claude Code", substring = true).onFirst().performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
    }) { TopicRoomStill() }
}
