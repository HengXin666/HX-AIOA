package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentProgress
import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.PresenceEntry
import com.hengxin.aioa.proto.ProgressCard
import com.hengxin.aioa.proto.ProgressStep
import com.hengxin.aioa.proto.RailBot
import com.hengxin.aioa.proto.RailWorkers
import com.hengxin.aioa.proto.Reactions
import com.hengxin.aioa.ui.chat.ReactionRow
import com.hengxin.aioa.ui.chat.Topic
import com.hengxin.aioa.ui.chat.TopicCard
import com.hengxin.aioa.ui.chat.TopicCardView
import com.hengxin.aioa.ui.chat.TopicChild
import com.hengxin.aioa.ui.chat.TopicChooseBody
import com.hengxin.aioa.ui.chat.TopicCreateBody
import com.hengxin.aioa.ui.chat.TopicEdit
import com.hengxin.aioa.ui.chat.TopicEntry
import com.hengxin.aioa.ui.chat.TopicFace
import com.hengxin.aioa.ui.chat.TopicField
import com.hengxin.aioa.ui.chat.TopicFilter
import com.hengxin.aioa.ui.chat.TopicGate
import com.hengxin.aioa.ui.chat.TopicLink
import com.hengxin.aioa.ui.chat.TopicListView
import com.hengxin.aioa.ui.chat.TopicPanelView
import com.hengxin.aioa.ui.chat.TopicPerson
import com.hengxin.aioa.ui.chat.TopicPickBar
import com.hengxin.aioa.ui.chat.TopicRail
import com.hengxin.aioa.ui.chat.TopicSendLabel
import com.hengxin.aioa.ui.chat.TopicSlot
import com.hengxin.aioa.ui.chat.TopicStatus
import com.hengxin.aioa.ui.chat.TopicSwitchRow
import com.hengxin.aioa.ui.chat.TopicTreeData
import com.hengxin.aioa.ui.chat.TopicUnsorted
import com.hengxin.aioa.ui.chat.Topics
import com.hengxin.aioa.ui.chat.UnsortedAttachBody
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

// 议题 (#833) 的真画法 (pages 的 TopicViews / TopicRoomViews + 群流排法 Topics.arrange), 假数据照样图 docs/design/mockups/topic.html 四帧;
// 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照 (同 ProgressCardShotTest)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/topic"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private const val VEIL = 0.32f
private const val MIN = 60_000L
private const val NOW = 1765500000000L

private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
private val HONG = Who("hong", "小红", WhoKind.Person, Color.Unspecified)
private val MING = Who("ming", "小明", WhoKind.Person, Color.Unspecified)
private val BOT = Who("bot", "小明的助手", WhoKind.Agent, Color.Unspecified, role = "本地 Agent · 小明 接入")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val FACES = mapOf("lin" to 1, "hong" to 2, "ming" to 3, "me" to 4)

private val TOPIC_PEOPLE = listOf(TopicPerson("hong", "小红"), TopicPerson("ming", "小明"), TopicPerson("bot", "小明的助手", agent = true))
private val WHITE = Topic(
    4512, "g1", "登录页白屏", TopicStatus.Open,
    TopicCard("找到登录页白屏的原因并修掉, 刷新不再需要", now = "小明的助手 定位到 Service Worker 缓存了旧 index.html", story = "小红 12:31 报告, 小明复现", refs = listOf(4512, 4380)),
    links = listOf(TopicLink(Topics.KIND_ISSUE, "https://github.com/HengXin666/HX-AIOA/issues/831", "登录页白屏")),
    by = "hong", at = NOW - 8 * MIN, last = NOW - 2 * MIN, count = 14, collected = listOf(4513, 4514), people = TOPIC_PEOPLE,
)
// 子项与关卡 (#2543): 白屏议题挂了看板四行与一个待评审的关卡
private val TREE = WHITE.copy(
    tree = TopicTreeData(
        listOf(
            TopicChild("repro", "复现白屏", "done", who = "小红"),
            TopicChild("fix", "SW 缓存改按构建号", "doing", who = "小明的助手", issue = 831, after = listOf("repro")),
            TopicChild("test", "回归登录页", "open", after = listOf("fix")),
            TopicChild("doc", "写进发版清单", "hold"),
        ),
        TopicGate("pending"),
    ),
)
private val BUILD = Topic(
    4400, "g1", "构建慢了一分钟", TopicStatus.Done,
    TopicCard("构建回到 3 分钟内", conclusion = "依赖缓存键带了时间戳, 改按 lockfile 算, 构建回到 2 分 10 秒。PR #812 已合入。"),
    by = "lin", last = NOW - 30 * MIN, count = 9, people = TOPIC_PEOPLE.take(1) + TopicPerson("lin", "林"),
)
private val REGRESS = Topic(4600, "g1", "发版前回归", TopicStatus.Open, TopicCard("发版前回归跑一遍", now = "小明: 发版前回归要不要再跑一遍"), last = NOW - 10_000, count = 2, people = listOf(TopicPerson("ming", "小明"), TopicPerson("me", "HX")))
private val DROPPED = Topic(4300, "g1", "换掉图标库", TopicStatus.Dropped, TopicCard("评估 lucide 之外的图标库", conclusion = "成本太高, 先不换"), last = NOW - 3 * 24 * 60 * MIN, count = 5)

/** 群流里的一条: topic 非空是议题卡 (end 为结论卡), inTopic 是发进议题的 (群流不出)。 */
private data class Line(val seq: Long, val who: Who, val text: String, val time: String, val topic: Topic? = null, val end: Boolean = false, val inTopic: Boolean = false)

private val STREAM = listOf(
    Line(4500, LIN, "今晚谁去吃烧烤", "12:30"),
    Line(4512, HONG, "登录页又白屏了, 刷新才好", "12:31"),
    Line(4513, MING, "我这也复现了, 控制台一堆 404", "12:32"),
    Line(4514, HONG, "上周 #4380 那张截图也是这样", "12:32"),
    Line(4520, ME, "烧烤算我一个", "12:35"),
    Line(4521, BOT, "原因: Service Worker 缓存了旧 index.html", "12:38", inTopic = true),
    // 同一张卡改过之后同 id 新 seq 重发: 只留最新一版, 放在它自己的 seq 4541 (#904, 不钉根 seq 4512)
    Line(4530, HONG, "议题卡", "12:39", topic = WHITE.copy(card = WHITE.card.copy(now = "旧的一版"))),
    // 结单 (#1086): 结论消息 4539, 卡同 id 重发到 4540 (已结); 群流只画卡这一张
    Line(4539, LIN, "议题卡", "12:40", topic = BUILD, end = true),
    Line(4540, LIN, "议题卡", "12:40", topic = BUILD),
    Line(4541, HONG, "议题卡", "12:40", topic = WHITE),
    Line(4545, MING, "发版前回归要不要再跑一遍", "12:41"),
)

private fun lineId(l: Line) = "m${l.seq}"

private val face: TopicFace = { p: TopicPerson, size: Dp ->
    KitAvatar(p.name, size, FACES[p.id]?.let { Face.Person(samplePhoto(it)) } ?: if (p.agent) Face.Agent(brandOf(p.name, p.id)) else Face.Person(null))
}

private fun whoFace(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, FACES[who.id]?.let { Face.Person(samplePhoto(it)) } ?: fallbackFace(who)) }

private fun arranged(unfolded: Set<Long>): List<TopicSlot<Line>> =
    Topics.arrange(STREAM, { it.seq }, { it.inTopic }, { l -> l.topic?.let { it to l.end } }, unfolded)

/** 群流 (同 App GroupRoom.sync): 卡不套气泡, 展开时收进的消息接在卡下。 */
@Composable
private fun StreamRoom(unfolded: Set<Long>) {
    val slots = remember(unfolded) { arranged(unfolded) }
    val room = remember(unfolded) {
        ChatRoomState(ME) { "12:42" }.apply {
            slots.forEachIndexed { i, s ->
                val l = s.item
                append(ChatMsg(lineId(l), l.who, l.text, l.time, bare = s.topic != null, divider = if (i == 0) "今天 12:30" else ""), animate = false)
            }
            names = true
            subtitle = "5 人 · 小明的助手 在读 · 2 个议题进行中"
        }
    }
    val byId = slots.associateBy { lineId(it.item) }
    val handler = remember(unfolded) {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who) = whoFace(who)
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = byId[msg.id]?.takeIf { it.topic != null }?.let { s ->
                { _: Color -> TopicCardView(s.topic!!, s.end, NOW, s.topic.id in unfolded, {}, {}, face) }
            }
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 5, actions = { TopicEntry(2) {} })
}

private val TOPIC_RX = mapOf(
    "t1" to """[{"emoji":"👀","users":[{"id":"bot","name":"小明的助手"}]}]""",
    "t2" to """[{"emoji":"👍","users":[{"id":"ming","name":"小明"},{"id":"me","name":"HX"},{"id":"hong","name":"小红"}]},{"emoji":"🎉","users":[{"id":"hong","name":"小红"}]}]""",
)

/** 议题内页: 顶上议题卡 (展开, 带改动记录), 议题里的消息, 输入框上方 "发到议题"。 */
@Composable
private fun TopicRoom(plus: Boolean = false, react: Boolean = false, open: Boolean = false, topic: Topic = WHITE) {
    val room = remember {
        ChatRoomState(ME) { "12:40" }.apply {
            listOf(
                ChatMsg("t1", MING, "派活给 @小明的助手 查清为什么登录页白屏; 输入: 引用里两条; 算完: 给出原因和修复 PR", "12:33", divider = "今天 12:33", at = listOf("小明的助手")),
                ChatMsg("t2", BOT, "原因: Service Worker 缓存了旧 index.html, 新版资源 404。已更新议题卡, 接着提修复 PR。", "12:38"),
                ChatMsg("t3", ME, "修的时候顺手把 SW 的版本号改成跟构建号走", "12:39"),
            ).forEach { append(it, animate = false) }
            names = true
            hint = Topics.ROOM_HINT
            subtitle = Topics.roomSub("AIOA 开发群", WHITE)
            extrasOpen = plus
        }
    }
    val edits = listOf(
        TopicEdit(2, WHITE.id, "bot", "小明的助手", NOW - 4 * MIN, TopicField.Now, "小明 复现中", WHITE.card.now!!),
        TopicEdit(1, WHITE.id, "hong", "小红", NOW - 9 * MIN, TopicField.Goal, "修白屏", WHITE.card.goal),
    )
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who) = whoFace(who)
            // 接入 Agent (#844): 议题页 + 里, 与群聊页同一处 (TopicPages 的 extras)
            override fun extras() = listOf(ChatAction("agent", "接入 Agent") {})
            // 表情反应 (#999): 议题内页同群聊那一行 (TopicPages 的 below / reactTop)
            override fun after(msg: ChatMsg): (@Composable () -> Unit)? = TOPIC_RX[msg.id]?.takeIf { react }?.let { l -> { ReactionRow(Reactions.parse(l), ME.id, {}, {}) } }
        }
    }
    ChatRoom(
        room, handler, WHITE.title,
        banner = { TopicPanelView(topic, open, {}, true, { _, _ -> }, {}, {}, face, edits, NOW, {}) },
        composerTop = { TopicSendLabel(WHITE.title) },
        actions = { HxButton("结议题", {}, Modifier.padding(end = 4.dp), variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "topic-done") },
    )
}

/** @ 开成议题的选择态: 起点线, 勾选 (闲聊 "烧烤算我一个" 已去掉), 输入框上方开关, 底栏; sheet 为真时盖上开议题弹层。 */
@Composable
private fun PickRoom(sheet: Boolean) {
    val lines = listOf(
        Line(4500, LIN, "今晚谁去吃烧烤", "12:20"),
        Line(4512, HONG, "登录页又白屏了, 刷新才好", "12:31"),
        Line(4513, MING, "我这也复现了, 控制台一堆 404", "12:32"),
        Line(4520, ME, "烧烤算我一个", "12:33"),
        Line(4514, HONG, "上周 #4380 那张截图也是这样", "12:34"),
    )
    val room = remember {
        ChatRoomState(ME) { "12:35" }.apply {
            lines.forEachIndexed { i, l -> append(ChatMsg(lineId(l), l.who, l.text, l.time, divider = if (l.seq == 4512L) Topics.ANCHOR_LINE else if (i == 0) "今天 12:20" else ""), animate = false) }
            names = true
            draft = "@小明的助手 查一下为什么白屏, 给个修复 PR"
            picked = setOf("m4512", "m4513", "m4514")
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who) = whoFace(who)
        }
    }
    ChatRoom(room, handler, "开成议题 · 已选 3 条", count = 5, composerTop = { TopicSwitchRow(true) {} }, bottom = { TopicPickBar(4, 3, "下一步", {}, {}) })
    if (sheet) SheetShot {
        TopicCreateBody(
            "开成议题", "查一下为什么白屏, 给个修复 PR", {}, listOf(TopicLink(Topics.KIND_ISSUE, "https://github.com/HengXin666/HX-AIOA/issues/831", "登录页白屏")),
            { null }, {}, "https://github.com/HengXin666/HX-AIOA", "发送并开议题", false, null, {},
        )
    }
}

/** 底部弹层 (同 App KitOverlay Sheet: 弹层在单独窗口里, 截图按 MentionShotTest 画同一张琉璃面与遮罩)。 */
@Composable
private fun SheetShot(content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Liuli.radius)
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = VEIL)))
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        SheetSurface(Modifier.fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet), content)
    }
}

// 进行中议题下 "N 个在干活" (切点 ui.chat.topic.rail, #30230): 登录页白屏 两个 (参与者 小明的助手 在跑单测, 范围在本议题的 审查助手 只有心跳进度), 发版前回归 一个卡住的
private val RAIL_BOTS = listOf(
    RailBot("ctx:bot", "小明的助手", card = ProgressCard(831, "小明的助手", "working", title = "登录页白屏", step = ProgressStep(2, 4, "写修复"), at = NOW - MIN)),
    RailBot("ctx:review", "审查助手", topic = WHITE.id, progress = AgentProgress("working", 831, "登录页白屏", step = ProgressStep(0, 3, "读 diff"), at = NOW - MIN)),
    RailBot("ctx:qa", "回归助手", card = ProgressCard(840, "回归助手", "blocked", title = "发版前回归", step = ProgressStep(1, 2, "跑回归"), blocker = "要主人批测试机", at = NOW - MIN)),
)
private val RAIL_TYPING = listOf(
    PresenceEntry("ctx:bot", "小明的助手", NOW + MIN, CtxWork(CtxWork.WORKING, due = NOW + 10 * MIN, live = "跑单测")),
    PresenceEntry("ctx:qa", "回归助手", NOW + MIN, CtxWork(CtxWork.WORKING, due = NOW + 10 * MIN)),
)
private val RAIL_PEOPLE = mapOf(WHITE.id to listOf("hong" to "小红", "ctx:bot" to "小明的助手"), REGRESS.id to listOf("ming" to "小明", "ctx:qa" to "回归助手"))
private fun railWorkers(t: Topic) = RailWorkers.of(t.id, RAIL_PEOPLE[t.id].orEmpty(), RAIL_BOTS, RAIL_TYPING, emptyList(), NOW)

@Composable
private fun ListPage(filter: TopicFilter, railOpen: Set<Long> = emptySet(), unsorted: List<TopicUnsorted> = emptyList()) = PageFrame("议题", {}, sub = "AIOA 开发群", action = PageAction("新议题", "plus") {}) {
    var opened by remember { mutableStateOf(railOpen) }
    val rail = TopicRail(::railWorkers, { (it.id in opened) != RailWorkers.OPEN }, { t -> opened = if (t.id in opened) opened - t.id else opened + t.id }, face)
    TopicListView(listOf(WHITE, BUILD, REGRESS, DROPPED), null, filter, {}, NOW, {}, {}, rail, unsorted, {}) {}
}

// 未归类视图 (切点 topic.unsorted.list): 本群没挂议题的派活, 次行是服务端拼好的状态句
private val UNSORTED = listOf(
    TopicUnsorted("g2", "Codex 修登录", NOW - 5 * MIN, "待报到 · 12/12 08:35 派"),
    TopicUnsorted("g1", "Claude 看构建", NOW - 90 * MIN, "已接入 · 12/12 07:10 派"),
)

@OptIn(ExperimentalTestApi::class)
class TopicShotTest {
    private fun shot(name: String, dark: Boolean = true, look: ChatLook = ChatLook.Qq, last: Boolean = false, test: DesktopComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    if (dark) {
                        AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)), chat = look)) {
                            WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } }
                        }
                    } else {
                        AioaTheme(Appearance(dark = false, chat = look)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            // 议题页画在窗口层 (Popup), 拍最上面那一层
            (if (last) onAllNodes(isRoot()).onLast() else onRoot()).captureRoboImage("$OUT/$name.png")
        }

    // 卡在自己最新的 seq (#904 主流按时间, 结论卡之后), 只留最新一版; 收进的两条与发进议题的那条都不在群流; 结论卡在原位
    @Test fun 群流_QQ_暗色() = shot("01-stream-qq-dark", test = {
        onAllNodesWithText("登录页白屏").assertCountEquals(1)
        onAllNodesWithText("构建慢了一分钟").assertCountEquals(1)
        onNodeWithText("2 条已收进议题, 展开").assertExists()
        onNodeWithText("我这也复现了, 控制台一堆 404").assertDoesNotExist()
        onNodeWithText("原因: Service Worker 缓存了旧 index.html").assertDoesNotExist()
        onNodeWithText("看过程").assertExists()
    }) { StreamRoom(emptySet()) }

    @Test fun 群流_QQ_亮色_展开() = shot("02-stream-qq-light-open", dark = false, test = {
        onNodeWithText("收起 2 条收进议题的消息").assertExists()
        onNodeWithText("我这也复现了, 控制台一堆 404").assertExists()
    }) { StreamRoom(setOf(WHITE.id)) }

    @Test fun 群流_Multica_暗色_展开() = shot("03-stream-multica-dark", look = ChatLook.Multica) { StreamRoom(setOf(WHITE.id)) }

    // 进行中议题下默认收起 (#30230, 同 Web 右栏): 只露 "N 个在干活", 不列 Agent
    @Test fun 议题列表_暗色() = shot("04-list-dark", test = {
        onNodeWithText("登录页白屏").assertExists()
        onNodeWithText("构建慢了一分钟").assertDoesNotExist()
        onNodeWithText(RailWorkers.label(2)).assertExists()
        onNodeWithText(RailWorkers.label(1)).assertExists()
        onNodeWithText("审查助手").assertDoesNotExist()
        onNodeWithText("回归助手").assertDoesNotExist()
    }) { ListPage(TopicFilter.Open) }

    // 点 "2 个在干活" 展开: 每个 Agent 一行, 状态, 当前进度; 别的议题仍收着
    @Test fun 议题列表_在干活_展开_暗色() = shot("04-list-workers-open-dark", test = {
        onNodeWithText(RailWorkers.label(2)).performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("审查助手").assertExists()
        onNodeWithText("第 3/4 步 · 写修复 · 跑单测").assertExists()
        onNodeWithText("第 1/3 步 · 读 diff").assertExists()
        onNodeWithText("回归助手").assertDoesNotExist()
    }) { ListPage(TopicFilter.Open) }

    @Test fun 议题列表_在干活_全展开_亮色() = shot("04-list-workers-open-light", dark = false, test = {
        onNodeWithText("第 2/2 步 · 跑回归 · 要主人批测试机").assertExists()
    }) { ListPage(TopicFilter.Open, setOf(WHITE.id, REGRESS.id)) }

    @Test fun 议题列表_全部_亮色() = shot("05-list-all-light", dark = false) { ListPage(TopicFilter.All) }

    // 没挂议题的派活列在最下面 "未归类" 一组, 只列不开议题
    @Test fun 议题列表_未归类_暗色() = shot("04-list-unsorted-dark", test = {
        onNodeWithText(Topics.UNSORTED_TITLE).assertExists()
        onNodeWithText("Codex 修登录").assertExists()
        onNodeWithText("已接入 · 12/12 07:10 派").assertExists()
    }) { ListPage(TopicFilter.Open, unsorted = UNSORTED) }

    @Test fun 议题列表_未归类_亮色() = shot("05-list-unsorted-light", dark = false) { ListPage(TopicFilter.Open, unsorted = UNSORTED) }

    @Test fun 未归类_解析() {
        val o = org.json.JSONObject("""{"topics":[],"hidden":0,"unsorted":[{"gid":"g1","name":"Claude","at":5,"line":"已接入 · 01/01 19:30 派"},{"name":"没 gid"}]}""")
        assertEquals(listOf(TopicUnsorted("g1", "Claude", 5, "已接入 · 01/01 19:30 派")), Topics.unsorted(o))
        assertEquals(emptyList<TopicUnsorted>(), Topics.unsorted(org.json.JSONObject("""{"topics":[],"hidden":0}""")))
    }

    // 议题卡默认收成一行 (#30230, 同 Web PinnedLine): 只写 现在: ..., 改动记录跟着收
    @Test fun 议题内页_暗色() = shot("06-room-dark", test = {
        onNodeWithText(Topics.SEND_LABEL).assertExists()
        onAllNodesWithText("改动记录").assertCountEquals(0)
        onAllNodesWithText("目标").assertCountEquals(0)
    }) { TopicRoom() }

    // 点开议题条 (#2534): 从条长成议题页 (窗口层), 同 v5 只有证据链; 原有改字段 "卡片" 与改动记录收在页头 ⋯ (#2584)
    @Test fun 议题内页_展开_暗色() = shot("06-room-open-dark", last = true, test = {
        onNodeWithText("验收").assertExists()
        onAllNodesWithText("卡片").assertCountEquals(0)
        onAllNodesWithText("改动记录").assertCountEquals(0)
        onAllNodesWithText("来龙去脉").assertCountEquals(0)
    }) { TopicRoom(open = true) }

    @Test fun 议题内页_亮色() = shot("07-room-light", dark = false) { TopicRoom() }

    // 子项与关卡 (#2543, 同 Web TopicTreeRows): 议题页 (窗口层) 证据链下面 关卡 chip 与 子项一组, 不收进 卡片, 在做的排前, 做完的沉底
    @Test fun 议题内页_子项关卡_暗色() = shot("13-room-tree-dark", last = true, test = {
        onNodeWithText("子项 1/4 完成").assertExists()
        onNodeWithText("待评审").assertExists()
        onNodeWithText("小明的助手 · issue #831").assertExists()
    }) { TopicRoom(open = true, topic = TREE) }

    @Test fun 议题内页_子项关卡_亮色() = shot("13-room-tree-light", dark = false, last = true) { TopicRoom(open = true, topic = TREE) }

    // 议题里的消息也有表情条 (#999): 我贴过的 👍 高亮, 两条各一个 谁贴了
    private fun roomReact(dark: Boolean, name: String) = shot(name, dark = dark, test = {
        onAllNodesWithText(Reactions.WHO_TITLE, useUnmergedTree = true).assertCountEquals(2)
    }) { TopicRoom(react = true) }

    @Test fun 议题内页_表情_亮色() = roomReact(false, "12-room-reactions-light")

    @Test fun 议题内页_表情_暗色() = roomReact(true, "12-room-reactions-dark")

    @Test fun 议题内页_加号接入Agent() = shot("11-room-plus-agent", test = { onNodeWithText("接入 Agent").assertExists() }) { TopicRoom(plus = true) }

    @Test fun 选择态_起点线_暗色() = shot("08-pick-dark", test = {
        onNodeWithText(Topics.ANCHOR_LINE).assertExists()
        onNodeWithText(Topics.pickNote(4, 3)).assertExists()
    }) { PickRoom(false) }

    @Test fun 开议题弹层_暗色() = shot("09-create-sheet-dark", test = { onNodeWithText("发送并开议题").assertExists() }) { PickRoom(true) }

    // #2594: 未归类行尾 挂到议题, 弹层第一行 新议题…, 下面进行中的议题
    @Test fun 挂到议题弹层_暗色() = shot("13-unsorted-attach-dark", test = {
        onNodeWithText(Topics.UNSORTED_ATTACH_NEW).assertExists()
        onNodeWithText(Topics.attachNote(UNSORTED[0].name)).assertExists()
    }) {
        ListPage(TopicFilter.Open, unsorted = UNSORTED)
        SheetShot { UnsortedAttachBody(UNSORTED[0], listOf(WHITE, BUILD, REGRESS, DROPPED), NOW, {}) {} }
    }

    @Test fun 挂到议题弹层_亮色() = shot("13-unsorted-attach-light", dark = false) {
        ListPage(TopicFilter.Open, unsorted = UNSORTED)
        SheetShot { UnsortedAttachBody(UNSORTED[0], listOf(WHITE, BUILD, REGRESS, DROPPED), NOW, {}) {} }
    }

    @Test fun 放进议题弹层_亮色() = shot("10-choose-sheet-light", dark = false) {
        StreamRoom(emptySet())
        SheetShot { TopicChooseBody(listOf(WHITE, BUILD, REGRESS), NOW) {} }
    }

    @Test fun 群流排法_卡在自己seq() = assertEquals(
        // 已结的 BUILD 只剩卡 (#1086), 结论消息 4539 不出
        listOf(4500L, 4512L, 4520L, BUILD.id, WHITE.id, 4545L),
        arranged(emptySet()).map { s -> s.topic?.takeIf { !s.end }?.id ?: s.item.seq },
    )
}
