package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AgentBench
import com.hengxin.aioa.kit.AgentBenchData
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ApprovalOption
import com.hengxin.aioa.kit.ApprovalRisk
import com.hengxin.aioa.kit.BenchChange
import com.hengxin.aioa.kit.BenchEvent
import com.hengxin.aioa.kit.BenchStep
import com.hengxin.aioa.kit.BenchStepState
import com.hengxin.aioa.kit.BenchTool
import com.hengxin.aioa.kit.ChatApproval
import com.hengxin.aioa.kit.ChatApprovalCard
import com.hengxin.aioa.kit.ChatComposer
import com.hengxin.aioa.kit.ChatContextBar
import com.hengxin.aioa.kit.ChatContextItem
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatRail
import com.hengxin.aioa.kit.ChatRoom
import com.hengxin.aioa.kit.ChatRoomHandler
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.ChatWorkRail
import com.hengxin.aioa.kit.ComposerChip
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.aioa.kit.hxPalette

// 布局 v2 S04 / S05 样稿: 运维群里 Agent 在工作 (上下文条, 工作轨, 审批卡, 输入坞芯片) 与 Agent 工作台

private const val RESTART = "sudo systemctl restart api.service"

@Composable
private fun dsh(): Who = Who("dsh", "DSH", WhoKind.Agent, hxPalette().chart2)

/** 审批卡样例: 命令全文, 目标, 理由, 范围, 风险; 主键只批准一次, 一直允许在 ⋯ 里。 */
fun demoApproval(who: Who, resolved: String? = null) = ChatApproval(
    id = "ap1", title = "DSH 请求执行", command = RESTART, who = who, commandNote = "execute",
    target = "nas · /srv/api · main", why = "连接池耗尽, 重启释放连接", risk = ApprovalRisk.High,
    once = ApprovalOption("once", "批准一次"), deny = ApprovalOption("reject", "拒绝"),
    more = listOf(ApprovalOption("session", "本会话都允许"), ApprovalOption("always", "一直允许")),
    resolved = resolved,
)

/** S04: 有 Agent 的群, 顶上上下文条 + 工作轨, 输入坞上方是等你批准的卡。 */
@Composable
fun AgentThreadDemo() {
    val c = Aioa.colors
    val pal = hxPalette()
    val agent = dsh()
    val me = Who("me", "我", WhoKind.Me, c.accent)
    val wang = Who("wang", "小王", WhoKind.Person, pal.chart3)
    val room = remember { ChatRoomState(me) { "11:06" } }
    val handler = remember { object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: com.hengxin.aioa.kit.Who): @androidx.compose.runtime.Composable (androidx.compose.ui.unit.Dp) -> Unit = { size -> com.hengxin.aioa.kit.KitAvatar(who.name, size, com.hengxin.aioa.kit.fallbackFace(who)) }
    } }
    LaunchedEffect(Unit) {
        room.append(ChatMsg("m1", wang, "线上 502 了, 看下", "11:02"), animate = false)
        room.append(ChatMsg("m2", agent, "我先看了 nginx 与 api 日志: upstream timed out (110), 连接池满了。", "11:03"), animate = false)
        room.append(ChatMsg("m3", me, "先别重启, 等我看下连接池", "11:04"), animate = false)
        room.append(ChatMsg("m4", agent, "好, 重启申请已发出, 等你批准。", "11:05"), animate = false)
        room.subtitle = "5 人 · 2 Agent"
        room.chips = listOf(ComposerChip("to", "DSH", "sparkles") {}, ComposerChip("ref", "引用 12 条") {})
        room.chipNote = "DSH 仍读全群; 这 12 条作为重点"
    }
    ChatRoom(
        room, handler, "运维群",
        banner = {
            ChatContextBar(listOf(ChatContextItem(agent, "读 本群 + 2 群", "处理到 #48213", 4)), {})
            ChatWorkRail(ChatRail(listOf(agent, Who("tester", "Tester", WhoKind.Agent, pal.chart4)), "DSH 正在输入… · Tester 在听", "dsh", .6f), {})
        },
        composerTop = { Box(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) { ChatApprovalCard(demoApproval(agent), {}) } },
    )
}

/** S05: Agent 工作台全版 (计划, 当前工具调用, 插话坞)。 */
@Composable
fun AgentBenchDemo() {
    val data = AgentBenchData(
        title = "Codex · nas", running = true,
        readouts = listOf("运行中", "aioa/main", "上下文 62%"), usage = "41.2K / 200K tok · $0.38",
        plan = listOf(
            BenchStep("复现 502", BenchStepState.Done), BenchStep("读 nginx 与 api 日志", BenchStepState.Done),
            BenchStep("定位连接池耗尽", BenchStepState.Doing), BenchStep("调大 pool 并重启", BenchStepState.Todo), BenchStep("回归验证", BenchStepState.Todo),
        ),
        events = listOf(BenchEvent("e1", "terminal", "execute · curl -I localhost", "1.2s"), BenchEvent("e2", "file-text", "read · nginx/error.log", "0.3s")),
        changes = listOf(BenchChange("server/config.yaml", 38, 12)),
        tool = BenchTool("execute", "grep -n pool config.yaml", "config.yaml:41  pool: 16\nconfig.yaml:42  idle: 4", true),
    )
    AgentBench(data, {}, onStop = {}, stopTitle = "停止 Codex 在 nas 上的会话?", bottom = {
        ChatComposer("先别动 nginx 配置", {}, {})
    })
}

/** 审批卡单件: 待批准与已在别处处理两态。 */
@Composable
fun ApprovalStatesDemo() {
    val agent = dsh()
    androidx.compose.foundation.layout.Column(Modifier.padding(16.dp)) {
        ChatApprovalCard(demoApproval(agent), {}, onTell = {})
        Box(Modifier.padding(top = 12.dp)) { ChatApprovalCard(demoApproval(agent, "已由 你 (平板) 批准一次 · 11:06"), {}) }
    }
}
