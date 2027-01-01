package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AgentWork
import com.hengxin.aioa.proto.FaceTag
import com.hengxin.aioa.ui.chat.StillSheet
import com.hengxin.aioa.ui.chat.ThreadEntryRow
import com.hengxin.aioa.ui.chat.ThreadRow
import com.hengxin.aioa.ui.chat.Topic
import com.hengxin.aioa.ui.chat.TopicAccept
import com.hengxin.aioa.ui.chat.TopicBarView
import com.hengxin.aioa.ui.chat.TopicCard
import com.hengxin.aioa.ui.chat.TopicFace
import com.hengxin.aioa.ui.chat.TopicOwner
import com.hengxin.aioa.ui.chat.TopicPanelView
import com.hengxin.aioa.ui.chat.TopicPerson
import com.hengxin.aioa.ui.chat.TopicStage
import com.hengxin.aioa.ui.chat.TopicStatus
import com.hengxin.aioa.ui.chat.TopicThreadSheet
import com.hengxin.aioa.ui.chat.TopicTrackData
import com.hengxin.aioa.ui.chat.WorkPillRow
import com.hengxin.aioa.ui.chat.WorkSheet
import com.hengxin.aioa.ui.settings.ThemeInput
import com.hengxin.aioa.ui.settings.withTheme
import com.hengxin.hxui.*
import java.awt.image.BufferedImage
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals

// 静下整个 App 一个页底 (#2578): 用 App 的外观管线与真件 (不是复刻) 画各页, 取页底像素, 必须全等; 弹层面必须是 Kit Rise 面
private const val W = 390
private const val H = 844
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/app/bg"
private const val SETTLE_MS = 1600L
private const val MIN = 60_000L
private const val NOW = 1767197280000L
// 页底取样: 左缘 1 dp, 竖向 55% (消息区与正文都让出左边距, 这里只有页底)
private const val PAGE_X_DP = 1
private const val PAGE_Y = 0.55f
// 系统栏条: 让出 24 dp, 在条里取样 (上 / 下各离边 4 dp)
private val STRIP = 24.dp
private const val STRIP_TOP = 4f / H
private const val STRIP_BOTTOM = 1f - 4f / H
// 弹层面取样: 横向居中, 弹层底部留白 (34 dp) 里离底 12 dp
private const val SHEET_BOTTOM_DP = 12

private val TOPIC = Topic(
    2423, "g1", "议题卡结构化字段", TopicStatus.Open, TopicCard("议题卡上要能看出谁负责、做到哪、怎么算做完、做在哪"),
    at = NOW - 9 * 60 * MIN, last = NOW - 18 * MIN, count = 12,
    track = TopicTrackData(
        state = TopicStage.Doing,
        owner = TopicOwner("ctx:codex", "Codex", NOW + 42 * MIN),
        acceptance = listOf(TopicAccept("a1", "两端议题卡显示证据链", "yes", "评审", "PR #2433"), TopicAccept("a2", "缺环标红", "unknown")),
        lastProgressAt = NOW - 18 * MIN,
    ),
)
private val DELEGATE = ThreadRow("t1", "Codex", "Claude Code", "delegate", "working", 2, "安卓议题卡显示 owner、验收、交付", 48221)
private val ENTRIES = listOf(
    ThreadEntryRow(1, "request", "Codex", "按交接包做，协议字段见 #2433", NOW - 50 * MIN),
    ThreadEntryRow(2, "progress", "Claude Code", "议题卡头部和验收列表画完", NOW - 5 * MIN),
)
private val WORKERS = listOf(
    WorkPillRow("ctx:codex", "Codex", "Codex: 画胶囊弹层", AgentWork("#789 安卓窗口只给定时巡群任务", "working", FaceTag("工作中", "info"), "", NOW - MIN, issue = 789, step = "第 4/6 步 · 画胶囊弹层", fill = 0.66f), true),
    WorkPillRow("ctx:claude", "Claude Code", "Claude Code: 等你定", AgentWork("#775 群文件按类型分组", "blocked", FaceTag("需要你看", "warning"), "", NOW - 3 * MIN, issue = 775, step = "第 3/4 步 · 分组规则", fill = 0.75f), false),
)
private val face: TopicFace = { p: TopicPerson, size: Dp -> KitAvatar(p.name, size, if (p.agent) Face.Agent(brandOf(p.name, p.id)) else Face.Person(null)) }
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val CODEX = Who("ctx:codex", "Codex", WhoKind.Agent, Color.Unspecified)

private object RoomHandler : ChatRoomHandler {
    override suspend fun send(msg: ChatMsg) = true
    override val onMention: (() -> Unit) get() = {}
    override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
}

@Composable
private fun rememberRoom(): ChatRoomState = remember {
    ChatRoomState(ME) { "21:08" }.apply {
        append(ChatMsg("m1", ME, "议题卡上要能看出谁负责、做到哪", "21:01"), animate = false)
        append(ChatMsg("m2", CODEX, "收到, 先做协议和服务端。", "21:02"), animate = false)
        names = true
    }
}

/** 群聊整页: 同 App GroupRoomPage, 聊天样式为静时 StillChat(room = true) 包 ChatRoom。 */
@Composable
private fun GroupRoom() = StillChat(room = true) { ChatRoom(rememberRoom(), RoomHandler, "AIOA 开发群", banner = { TopicBarView(TOPIC) {} }) }

/** 议题内页: 同 App TopicRoomPage, ChatRoom 顶上是 TopicPanelView; open 为真时议题页长出来盖满。 */
@Composable
private fun TopicRoom(open: Boolean) = ChatRoom(rememberRoom(), RoomHandler, TOPIC.title, banner = {
    TopicPanelView(TOPIC, open, {}, true, { _, _ -> }, {}, {}, face, null, NOW, {})
})

// y: 页底取样的竖向位置; 默认 PAGE_Y
private class Scene(val name: String, val sheet: Boolean, val y: Float = PAGE_Y, val body: @Composable () -> Unit)

private val SCENES = listOf(
    // 首页: App 根 (MainActivity 的根容器), 首页层自己不画底
    Scene("home", false) { KitRowGroup { KitRow("AIOA 开发群", sub = "Codex: 收到") } },
    Scene("data", false) { StillData(page = true) { HxPageHeader("资源站", onBack = {}) } },
    Scene("group-room", false) { GroupRoom() },
    // 状态栏与手势条: 同 BusShell 会话层, 根 page 铺满再让出系统栏 (桌面没有 inset, 按 STRIP 让), 取让出的那条
    Scene("status-strip", false, STRIP_TOP) { Box(Modifier.padding(vertical = STRIP)) { GroupRoom() } },
    Scene("gesture-strip", false, STRIP_BOTTOM) { Box(Modifier.padding(vertical = STRIP)) { GroupRoom() } },
    Scene("topic-page", false) { TopicRoom(open = true) },
    Scene("topic-room", false) { TopicRoom(open = false) },
    Scene("thread-sheet", true) {
        GroupRoom()
        StillSheet(true, {}, top = SheetMetrics.THREAD_TOP) { TopicThreadSheet(DELEGATE, TOPIC.id, ENTRIES, null, NOW, onOpenTopic = {}, onEscalate = {}) {} }
    },
    Scene("work-sheet", true) {
        GroupRoom()
        WorkSheet(true, WORKERS, {}, {})
    },
)

@OptIn(ExperimentalTestApi::class)
class PageBgShotTest {
    private fun hex(argb: Int) = "#%06X".format(argb and 0xFFFFFF)

    // 截图自己写 PNG: 对比模式下 captureRoboImage 不落原名文件, 取样也不能读它
    private fun render(scene: Scene, dark: Boolean): BufferedImage {
        var img: BufferedImage? = null
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    // App 的外观管线: AppearancePrefs.resolve 的 Appearance 加默认主题 (ThemeSeedHost.withTheme), 聊天样式静
                    AioaTheme(Appearance(dark = dark, radius = AIOA_RADIUS, chat = ChatLook.Still).withTheme(ThemeInput(null, null, emptyMap()))) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { scene.body() }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            img = onAllNodes(isRoot()).onFirst().captureToImage().toAwtImage()
        }
        val out = img!!
        ImageIO.write(out, "png", File(OUT, "${scene.name}-${if (dark) "dark" else "light"}.png").apply { parentFile.mkdirs() })
        return out
    }

    private fun check(dark: Boolean) {
        val rise = (if (dark) StillChatSkin.dark else StillChatSkin.light).surface.toArgb()
        val lines = mutableListOf<String>()
        val pages = mutableMapOf<String, Int>()
        val sheets = mutableMapOf<String, Int>()
        for (s in SCENES) {
            val img = render(s, dark)
            val page = img.getRGB((PAGE_X_DP * SCALE).toInt(), (img.height * s.y).toInt())
            if (s.sheet) {
                val surf = img.getRGB(img.width / 2, img.height - ((SheetMetrics.INSET.value + SHEET_BOTTOM_DP) * SCALE).toInt())
                sheets[s.name] = surf
                lines += "${s.name}\tsheet=${hex(surf)}\tbehind=${hex(page)}"
            } else {
                pages[s.name] = page
                lines += "${s.name}\tpage=${hex(page)}"
            }
        }
        lines += "rise-surface\t${hex(rise)}"
        File(OUT, "bg-pixels-${if (dark) "dark" else "light"}.txt").writeText(lines.joinToString("\n", postfix = "\n"))
        println(lines.joinToString("\n"))
        val want = pages.getValue("home")
        assertEquals(mapOf<String, String>(), pages.filterValues { it != want }.mapValues { hex(it.value) }, "页底不是 ${hex(want)} 的页")
        assertEquals(mapOf<String, String>(), sheets.filterValues { it != rise }.mapValues { hex(it.value) }, "弹层面不是 Rise 面 ${hex(rise)}")
    }

    @Test fun 一个页底_暗色() = check(true)
    @Test fun 一个页底_亮色() = check(false)
}
