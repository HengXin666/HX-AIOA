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
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.chat.StillSheet
import com.hengxin.aioa.ui.chat.ThreadEntryRow
import com.hengxin.aioa.ui.chat.ThreadRow
import com.hengxin.aioa.ui.chat.Topic
import com.hengxin.aioa.ui.chat.TopicAccept
import com.hengxin.aioa.ui.chat.TopicAcceptVia
import com.hengxin.aioa.ui.chat.TopicCard
import com.hengxin.aioa.ui.chat.TopicFace
import com.hengxin.aioa.ui.chat.TopicPage
import com.hengxin.aioa.ui.chat.TopicPerson
import com.hengxin.aioa.ui.chat.TopicStatus
import com.hengxin.aioa.ui.chat.TopicThreadList
import com.hengxin.aioa.ui.chat.TopicThreadSheet
import com.hengxin.aioa.ui.chat.TopicThreads
import com.hengxin.aioa.ui.chat.TopicTrackData
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// #2548 评审通过标验收: 议题页验收清单与评审线程弹层, 每条验收 状态 + 来源 (验证: 谁 · 来自协作 t7 接受 #3) + 何时; 同 Web topic-mock &accept
// 机位同 TopicStillShotTest (新稿 v5, 390x844 dp, 2 倍, 状态栏让出 52)
private const val W = 390
private const val H = 844
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/topic-accept"
private const val SETTLE_MS = 1600L
private const val NOW = 1767197280000L
private const val MIN = 60_000L
private val STATUS = 52.dp
private const val BEHIND = 0.35f

private val VIA = TopicAcceptVia("t7", 3, "Hark")
private val ACCEPT = listOf(
    TopicAccept("a1", "给出根因与复现步骤", "yes", "ctx:ctx_hark", at = NOW - 3 * MIN, via = VIA),
    TopicAccept("a2", "附一条能跑的命令与退出码", "yes", "ctx:ctx_hark", at = NOW - 3 * MIN, via = VIA),
    TopicAccept("a3", "两端截图", "yes", "HX", at = NOW - 40 * MIN),
    TopicAccept("a4", "单测覆盖", "yes", "ctx:ctx_hark", at = NOW - 3 * MIN, via = VIA),
)
private val TOPIC = Topic(
    4512, "g1", "登录页白屏", TopicStatus.Open, TopicCard("找到登录页白屏的原因并修掉"),
    at = NOW - 60 * MIN, last = NOW - 2 * MIN, count = 6, track = TopicTrackData(acceptance = ACCEPT),
)
private val REVIEW = ThreadRow("t7", "小明的助手", "Hark", "review", "accepted", 1, "评审登录页白屏的修复", 3)
private val THREADS = TopicThreadList(listOf(REVIEW), emptyList())
private val ENTRIES = listOf(
    ThreadEntryRow(1, "request", "小明的助手", "评审登录页白屏的修复", NOW - 6 * MIN),
    ThreadEntryRow(2, "ack", "Hark", "我来评审, 验收按议题卡上还没过的几条", NOW - 5 * MIN),
    ThreadEntryRow(3, "accept", "Hark", "接受 #1", NOW - 3 * MIN),
)

private val face: TopicFace = { p: TopicPerson, size: Dp -> KitAvatar(p.name, size, if (p.agent) Face.Agent(brandOf(p.name, p.id)) else Face.Person(null)) }

@OptIn(ExperimentalTestApi::class)
class TopicAcceptShotTest {
    private fun shot(name: String, dark: Boolean, inset: Boolean = true, test: DesktopComposeUiTest.() -> Unit, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    AioaTheme(Appearance(dark = dark)) {
                        StillChat { Box(Modifier.fillMaxSize().background(Aioa.colors.background).padding(top = if (inset) STATUS else 0.dp)) { content() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            onAllNodes(isRoot()).onFirst().captureRoboImage("$OUT/$name.png")
        }

    // 议题页: 验收清单四条全过, 三条写着 验证: Hark · 来自协作 t7 接受 #3
    private fun page(dark: Boolean) = shot(if (dark) "01-page-dark" else "02-page-light", dark, test = {
        onNodeWithText("给出根因与复现步骤").assertExists()
    }) { TopicPage(TOPIC, NOW, true, { _, _ -> }, {}, {}, face, null, {}, "", THREADS, { ENTRIES }, {}) }

    // 评审线程弹层: 先列这条线程标过的三条验收, 再是时间线
    private fun sheet(dark: Boolean) = shot(if (dark) "03-thread-dark" else "04-thread-light", dark, inset = false, test = {
        onNodeWithText("小明的助手 → Hark").assertExists()
        onNodeWithText("验收 · 给出根因与复现步骤").assertExists()
    }) {
        Column(Modifier.fillMaxSize().padding(top = STATUS).alpha(BEHIND)) { HxConversationHeader("AIOA 开发群") }
        StillSheet(true, {}, top = STATUS + SheetMetrics.THREAD_TOP) {
            TopicThreadSheet(REVIEW, TOPIC.id, ENTRIES, null, NOW, accepts = TopicThreads.accepts(ACCEPT, REVIEW.id), onOpenTopic = {}) {}
        }
    }

    @Test fun 验收来源议题页_暗色() = page(true)
    @Test fun 验收来源议题页_亮色() = page(false)
    @Test fun 验收来源线程弹层_暗色() = sheet(true)
    @Test fun 验收来源线程弹层_亮色() = sheet(false)
}
