package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

private const val WIDTH = 390
private const val HEIGHT = 720
private const val OUT_DIR = "build/outputs/roborazzi"
private val AGENT = Who("dsh", "DSH", WhoKind.Agent, Color(0xFF5B8DEF))

private val APPROVAL = ChatApproval(
    id = "ap1", title = "DSH 请求执行", command = "sudo systemctl restart api.service", who = AGENT, commandNote = "execute",
    target = "nas · /srv/api · main", why = "连接池耗尽, 重启释放连接", risk = ApprovalRisk.High,
    once = ApprovalOption("once", "批准一次"), deny = ApprovalOption("reject", "拒绝"),
    more = listOf(ApprovalOption("always", "一直允许")),
)

/** 会话里的 Agent 件 (布局 v2 S04 / S05) 明暗各一张。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class ChatAgentShotTest {

    private fun shot(name: String, content: @Composable () -> Unit) {
        for (dark in listOf(false, true)) {
            runDesktopComposeUiTest(WIDTH, HEIGHT) {
                setContent {
                    AioaTheme(Appearance(dark = dark)) {
                        Column(Modifier.fillMaxSize().background(Aioa.colors.background).padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
                    }
                }
                onRoot().captureRoboImage("$OUT_DIR/$name-${if (dark) "dark" else "light"}.png")
            }
        }
    }

    @Test
    fun contextAndRail() = shot("chat_agent_bars") {
        ChatContextBar(listOf(ChatContextItem(AGENT, "读 本群 + 2 群", "处理到 #48213", 4)), {})
        ChatWorkRail(ChatRail(listOf(AGENT), "DSH 正在输入…", "dsh", .6f), {})
    }

    @Test
    fun approval() = shot("chat_approval") {
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ChatApprovalCard(APPROVAL, {}, onTell = {})
            ChatApprovalCard(APPROVAL.copy(resolved = "已由 你 (平板) 批准一次 · 11:06"), {})
        }
    }

    @Test
    fun bench() = shot("agent_bench") {
        AgentBench(
            AgentBenchData(
                "Codex · nas", true, listOf("运行中", "aioa/main", "上下文 62%"), "41.2K / 200K tok",
                plan = listOf(BenchStep("复现 502", BenchStepState.Done), BenchStep("定位连接池耗尽", BenchStepState.Doing), BenchStep("回归验证", BenchStepState.Todo)),
                tool = BenchTool("execute", "grep -n pool", "config.yaml:41  pool: 16", true),
            ),
            {},
        )
    }
}
