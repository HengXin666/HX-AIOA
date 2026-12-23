package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentFace
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.AgentProgress
import com.hengxin.aioa.proto.AgentWorks
import com.hengxin.aioa.proto.ProgressCard
import com.hengxin.aioa.proto.ProgressCkpt
import com.hengxin.aioa.proto.ProgressPr
import com.hengxin.aioa.proto.ProgressStep
import com.hengxin.aioa.proto.RailState
import com.hengxin.aioa.ui.chat.RailAgent
import com.hengxin.aioa.ui.chat.RailAgentsView
import com.hengxin.aioa.ui.chat.WorkPillRow
import com.hengxin.aioa.ui.chat.WorkPillView
import com.hengxin.aioa.ui.chat.workPillText
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// Agent 在做的活 (#789, 切点 ui.chat.agent.work): 工作中胶囊的弹层与群成员页 Agent 行, 群聊里输入框上的胶囊与停在群聊上的底部弹层 (#823 评审); 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/chat"
private const val WALL_DIM = 0.35f
private const val NOW = 1765500000000L
private const val MIN = 60_000L
private const val REPO = "https://github.com/HengXin666/HX-AIOA"

private fun card(issue: Int, title: String, agent: String, state: String, step: ProgressStep?, at: Long, ckpt: ProgressCkpt? = null, pr: ProgressPr? = null, blocker: String? = null) =
    ProgressCard(issue, agent, state, title = title, url = "$REPO/issues/$issue", step = step, ckpt = ckpt, pr = pr, blocker = blocker, at = at)

// 计划项 (#827): 弹层行里画成 To Do 清单
private val CODEX_PLAN = listOf("读 issue 与评论", "协议加 todo", "安卓显示模型", "画胶囊弹层", "补单测与样例", "出截图")
private val LONG_PLAN = (1..12).map { "计划第 $it 项" }
private val CODEX = card(789, "安卓: 接入窗口只给定时巡群任务框, 胶囊与 Agent 行显示进度", "Codex", "working", ProgressStep(3, 6, "画胶囊弹层", CODEX_PLAN), NOW - 2 * MIN, ProgressCkpt("verify", "跑 AgentWorkTest", NOW - 2 * MIN), ProgressPr(820, "$REPO/pull/820"))
private val CLAUDE = card(775, "群文件按类型分组", "Claude Code", "blocked", ProgressStep(2, 4, "定分组规则"), NOW - 9 * MIN, blocker = "等你定压缩包算不算文档")
private val HARK_NOW = AgentProgress("working", step = ProgressStep(0, 3, "读 issue 与评论"), ckpt = ProgressCkpt("research", "读 issue 与评论", NOW - MIN), at = NOW - MIN)

private val PILL = listOf(
    WorkPillRow("ctx:codex", "Codex", "Codex: 正在改 AgentWorkView.kt", AgentWorks.of("ctx:codex", CODEX, null, emptyList(), "正在改 AgentWorkView.kt"), true, AgentFace(product = "codex")),
    WorkPillRow("ctx:claude", "Claude Code", "", AgentWorks.of("ctx:claude", CLAUDE, null, emptyList()), false, AgentFace(product = "claude")),
    WorkPillRow("ctx:hark", "Hark", "Hark 工作中", AgentWorks.of("ctx:hark", null, HARK_NOW, emptyList()), true, AgentFace(product = "hark")),
    WorkPillRow("ctx:gemini", "Gemini CLI", "Gemini CLI: 正在读群消息", null, true, AgentFace(product = "gemini")),
)

private val RAIL = listOf(
    RailAgent("agent:k1", "linux.do 早报", "${AgentKind.CLOUD_POLL.title} · ${AgentKinds.CLOUD_NOTE}", RailState.ONLINE, AgentFace(), poll = true),
    RailAgent("ctx:codex", "Codex", AgentKinds.railSub(AgentKind.LOCAL, "恒心"), RailState.BUSY, AgentFace(product = "codex"), work = PILL[0].work),
    RailAgent("ctx:claude", "Claude Code", AgentKinds.railSub(AgentKind.LOCAL, "小明"), RailState.OFFLINE, AgentFace(product = "claude"), work = PILL[1].work),
    RailAgent("ctx:hark", "Hark", AgentKinds.railSub(AgentKind.CLOUD_USER, "恒心"), RailState.ONLINE, AgentFace(product = "hark"), work = PILL[2].work),
    // 卡还开着但它离线了: 行尾写离线, 不写工作中
    RailAgent("ctx:grok", "Grok", AgentKinds.railSub(AgentKind.CLOUD_USER, "小雨"), RailState.OFFLINE, AgentFace(product = "grok"), work = AgentWorks.of("ctx:grok", card(731, "信息流首屏分组", "Grok", "working", ProgressStep(1, 3), NOW - 90 * MIN), null, emptyList())),
    RailAgent("ctx:gemini", "Gemini CLI", AgentKinds.railSub(AgentKind.LOCAL, "小雨"), RailState.ONLINE, AgentFace(product = "gemini")),
)

// 群聊里的胶囊 (同 App GroupRoomPage 的 workRail): 几条消息, 输入框上方一条工作中胶囊, 点开是 KitOverlay 底部弹层
private const val ROOM = "HX-AIOA 开发"
private const val ROOM_NOW = "22:08"
private const val ROOM_SUB = "4 人在线"
private const val ROOM_COUNT = 4
private val AGENT_TINT = Color(0xFFFF6A3D)
private val ME = Who("me", "恒心", WhoKind.Me, Color(0xFF9DB4FF))
private val XIAOYU = Who("xy", "小雨", WhoKind.Person, Color(0xFF7DD3FC))
private val CODEX_WHO = Who("ctx:codex", "Codex", WhoKind.Agent, AGENT_TINT, role = "Agent")
private val ROOM_MSGS = listOf(
    ChatMsg("w1", ME, "@Codex 把 #789 的胶囊弹层做完, 截图带上群聊", "22:01", divider = "今天 22:01"),
    ChatMsg("w2", CODEX_WHO, "收到, 先读 issue 与评论, 再改 `AgentWorkView.kt`", "22:02"),
    ChatMsg("w3", XIAOYU, "群文件分组那个 Claude 卡住了, 等你定压缩包算不算文档", "22:05"),
    ChatMsg("w4", ME, "压缩包算文档, 我去回它", "22:06"),
)
private val PILL_RAIL = ChatRail(PILL.map { Who(it.id, it.name, WhoKind.Agent, AGENT_TINT) }, workPillText(PILL), PILL.first { it.running }.id)

@Composable
private fun WorkChatPage() {
    val room = remember { ChatRoomState(ME) { ROOM_NOW }.apply { ROOM_MSGS.forEach { append(it, animate = false) }; names = true; subtitle = ROOM_SUB } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override val onMention: (() -> Unit)? = {}
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
        }
    }
    ChatRoom(room, handler, ROOM, count = ROOM_COUNT, composerTop = { ChatWorkRail(PILL_RAIL, {}) })
}

class AgentWorkShotTest {
    // inPage: 套 LiuliPage (单独的件); 群聊页自己有顶栏与输入栏, 不套
    private fun shot(name: String, dark: Boolean, inPage: Boolean = true, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark, liuli = liuliPalette(liuliSource(wall)))) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { if (inPage) LiuliPage { page() } else page() } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 胶囊弹层() = listOf(true, false).forEach { d -> shot("11-agent-work-pill", d) { WorkPillView(PILL, {}, {}) } }

    /** To Do 清单 (#827): 项多时只露正在做的前后 3 项, 上下各一行收起。 */
    @Test fun 计划清单() = listOf(true, false).forEach { d ->
        val long = card(827, "安卓: 工作中弹层显示 Agent 计划清单", "Codex", "working", ProgressStep(6, 12, LONG_PLAN[6], LONG_PLAN), NOW - MIN)
        val rows = listOf(PILL[0], WorkPillRow("ctx:codex2", "Codex", "", AgentWorks.of("ctx:codex2", long, null, emptyList()), true, AgentFace(product = "codex")))
        shot("11-agent-work-todo", d) { WorkPillView(rows, {}, {}) }
    }

    @Test fun 成员页Agent行() = listOf(true, false).forEach { d ->
        shot("11-agent-work-rail", d) { Column(Modifier.padding(horizontal = 12.dp, vertical = 16.dp)) { SectionTitle("Agent"); RailAgentsView(RAIL, {}) } }
    }

    /** 群聊里输入框上方的工作中胶囊 (入口 2)。 */
    @Test fun 群聊里的胶囊() = listOf(true, false).forEach { d -> shot("11-agent-work-chip", d, inPage = false) { WorkChatPage() } }

    /** 点开胶囊: 真 KitOverlay 底部弹层停在群聊上, 遮罩, 把手, 贴底按内容高。 */
    @Test fun 群聊上的胶囊弹层() = listOf(true, false).forEach { d ->
        shot("11-agent-work-sheet", d, inPage = false) {
            WorkChatPage()
            KitOverlay(onClose = {}, kind = KitOverlayKind.Sheet) { WorkPillView(PILL, {}, {}) }
        }
    }
}
