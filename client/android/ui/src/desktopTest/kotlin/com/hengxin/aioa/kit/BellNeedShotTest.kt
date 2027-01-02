package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.NeedMeItem
import com.hengxin.aioa.proto.NeedMeView
import com.hengxin.aioa.ui.bus.BELL_TITLE
import com.hengxin.aioa.ui.bus.NEED_IGNORE
import com.hengxin.aioa.ui.bus.NEED_LOOK
import com.hengxin.aioa.ui.bus.NeedFace
import com.hengxin.aioa.ui.bus.NeedFaceCard
import com.hengxin.aioa.ui.bus.NeedKind
import com.hengxin.aioa.ui.bus.NeedLane
import com.hengxin.aioa.ui.bus.NeedSheet
import com.hengxin.aioa.ui.bus.TAG_ASK
import com.hengxin.aioa.ui.bus.TAG_CRITICAL
import com.hengxin.aioa.ui.bus.TAG_GATE
import com.hengxin.aioa.ui.bus.TAG_MENTION
import com.hengxin.aioa.ui.bus.TAG_RISKY
import com.hengxin.aioa.ui.bus.needTag
import com.hengxin.aioa.ui.bus.remoteFace
import com.hengxin.aioa.ui.bus.taskFace
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 铃铛 "需要你" (#2559 新稿 v5): 画 App 真用的 NeedSheet (KitOverlay Rise, 静皮) + NeedLane + 决策卡, 卡由 App 同一套 taskFace / remoteFace 从数据拼出;
// 同 v5 一台手机 390x844 dp, 2 倍, 状态栏让出 52 (桌面窗口没有状态栏 inset, 顶边按 52 + NEED_TOP 给, 同真机 状态栏 + 44)
private const val W = 390
private const val H = 844
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/bell-need"
private const val SETTLE_MS = 1600L
private val STATUS = 52.dp

// 三件, 照 v5 展板: 等我拍板的任务 (Agent 给的三个选项), 议题关卡待评审 (服务端列的, 本机没快照), 本地 Agent 上报要人
private val TASK = TaskCardData(
    "t1", "Codex", "协作线程协议", TaskPhase.Waiting, "3 分钟前",
    summary = "分歧：旧 ctx ask 不挂议题时，线程落进“探活议题”，还是只问不落？", question = "Codex 和 Claude Code 来回 4 轮没结论",
    options = listOf(TaskOption("ask", "只问不落"), TaskOption("probe", "落探活议题"), TaskOption("thread", "看线程")),
)
private val GATE = NeedMeItem("g:2423", NeedKind.Gate.wire, "议题卡结构化字段", 0L, channel = "g1", topic = 2423)
private val ASK = NeedMeItem("a:l:grok", NeedKind.Ask.wire, "Grok 要人: 主力号鉴权失效, 登录后从第 3 步续跑", 0L, channel = "g1")

/** 铃铛协作道的三张卡 (首页铃铛截图 05-bell-sheet 也用这份) */
internal fun bellNeedFaces(): List<NeedFace> = listOf(
    taskFace("t:t1", TASK) {},
    remoteFace(GATE, "18 分钟前", {}) {},
    remoteFace(ASK, "26 分钟前", {}) {},
)

@OptIn(ExperimentalTestApi::class)
class BellNeedShotTest {
    @Composable
    private fun Bell() {
        val f = bellNeedFaces()
        NeedSheet({}, listOf("协作 ${f.size}", "数据"), 0, {}, top = STATUS + SheetMetrics.NEED_TOP) {
            NeedLane(f.size, {}) { NeedFaceCard(f[it]) }
        }
    }

    private fun shot(dark: Boolean) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark)) {
                    StillChat { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { Bell() } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText(BELL_TITLE).assertExists()
        onNodeWithText("协作 3").assertExists()
        onNodeWithText("#2423 · 18 分钟前").assertExists()
        onNodeWithText(TAG_GATE).assertExists()
        onNodeWithText(TAG_ASK).assertExists()
        onNodeWithText("落探活议题").assertExists()
        // 升起弹层是 KitOverlay Rise 的窗口层 (第二个根); 截图取整张画面, 按第一个根 (整窗) 裁
        onAllNodes(isRoot()).onFirst().captureRoboImage("$OUT/need-${if (dark) "dark" else "light"}.png")
    }

    @Test fun 需要你_暗色() = shot(true)
    @Test fun 需要你_亮色() = shot(false)

    @Test fun 红字标签按数据() {
        assertNull(needTag(NeedKind.Task))
        assertEquals(TAG_RISKY, needTag(NeedKind.Task, danger = true))
        assertEquals(TAG_GATE, needTag(NeedKind.Gate))
        assertEquals(TAG_ASK, needTag(NeedKind.Ask))
        assertEquals(TAG_MENTION, needTag(NeedKind.Mention))
        assertEquals(TAG_CRITICAL, needTag(NeedKind.Event, tone = Tone.Critical))
        assertNull(needTag(NeedKind.Event, tone = Tone.Normal))
        assertNull(bellNeedFaces()[0].tag)
        assertEquals(TAG_RISKY, taskFace("t:x", TASK.copy(danger = true)) {}.tag)
    }

    @Test fun 服务端那件的按钮() {
        val gate = remoteFace(GATE, "1 分钟前", {}) {}
        assertEquals(listOf(NeedMeView.LOOK_TOPIC), gate.actions.map { it.label })
        assertEquals("待评审: 议题卡结构化字段", gate.title)
        assertEquals("#2423 · 1 分钟前", gate.source)
        val ev = remoteFace(NeedMeItem("e:1", NeedKind.Event.wire, "磁盘 92%", 0L, channel = "g1"), "1 分钟前", {}) {}
        assertEquals(listOf(NEED_LOOK, NEED_IGNORE), ev.actions.map { it.label })
        val lone = remoteFace(NeedMeItem("t:9", NeedKind.Task.wire, "等你答", 0L), "1 分钟前", {}) {}
        assertEquals(emptyList(), lone.actions.map { it.label })
        assertNull(lone.tag)
    }
}
