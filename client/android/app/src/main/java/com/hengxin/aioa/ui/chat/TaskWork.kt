package com.hengxin.aioa.ui.chat

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.AgentBench
import com.hengxin.aioa.kit.AgentBenchData
import com.hengxin.aioa.kit.ApprovalOption
import com.hengxin.aioa.kit.ApprovalRisk
import com.hengxin.aioa.kit.BenchEvent
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.ChatApproval
import com.hengxin.aioa.kit.ChatApprovalCard
import com.hengxin.aioa.kit.ChatComposer
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.WhoKind
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.options
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

// 任务 (交互 Agent, harness) 在会话里的样子 (布局 v2 S04 审批卡, S05 工作台降级版): 只用今天就有的字段 (prompt, progress, step, 任务日志)
private const val GET = "GET"
private const val ACT_CANCEL = "cancel"
private const val UNDECLARED = "未声明命令"
private const val PERCENT = 100
private const val MINUTE_MS = 60_000L
private const val HOUR_MIN = 60
private val ACTIVE = setOf(Constants.TASK_RUNNING, Constants.TASK_WAITING)

private fun TaskSnapshot.who(): Who {
    val name = agent.ifEmpty { Constants.HARNESS }
    return Who(name, name, WhoKind.Agent, colorOf(name))
}

/**
 * 任务提问 → 审批卡: 命令字段要等 G16 (exec.cmd), 今天井里放提问并标 "未声明命令"; 目标 = subject 或 agent;
 * 风险 = danger -> 高; 理由 = summary。style primary 的 (没有就 approve) 是主键 "批准一次", 拒绝常驻, 其余进 ⋯。
 * 高风险又没声明命令时主键也要二次确认。
 */
internal fun TaskSnapshot.approval(pending: String?): ChatApproval? {
    val p = prompt ?: return null
    if (state != Constants.TASK_WAITING) return null
    val opts = options()
    val primary = opts.firstOrNull { it.style == ButtonStyle.Primary } ?: opts.firstOrNull { it.id == Constants.ACT_APPROVE } ?: opts.firstOrNull { it.id != Constants.ACT_REJECT }
    val deny = opts.firstOrNull { it.id == Constants.ACT_REJECT } ?: TaskOption(Constants.ACT_REJECT, "拒绝")
    val rest = opts.filter { it != primary && it.id != Constants.ACT_REJECT }
    return ChatApproval(
        id = id,
        title = title.ifEmpty { "${who().name} 请求确认" },
        command = p.question,
        who = who(),
        commandNote = UNDECLARED,
        target = subject ?: agent,
        why = summary.orEmpty(),
        risk = if (p.danger) ApprovalRisk.High else ApprovalRisk.Unknown,
        once = primary?.let { ApprovalOption(it.id, if (it.id == Constants.ACT_APPROVE) "批准一次" else it.label) },
        deny = ApprovalOption(deny.id, deny.label),
        more = rest.map { ApprovalOption(it.id, it.label) },
        confirmOnce = p.danger,
        busy = pending != null,
    )
}

/** 卡上选定的答复提交给任务; 要二次确认的已在卡里确认过, 所以带 confirm。 */
internal fun ChatModel.pick(task: TaskSnapshot, o: ApprovalOption) {
    val opt = task.options().firstOrNull { it.id == o.id } ?: TaskOption(o.id, o.label)
    answer(task, opt, confirm = task.prompt?.danger == true)
}

/** 归到这个会话的任务 (事件带 channel 的), 等你批准的在前。任务进会话需 G11, 之前多半为空。 */
internal fun ChatModel.tasksIn(channel: String): List<TaskSnapshot> =
    feed.tasks.values.filter { it.state in ACTIVE && feed.taskChannel[it.id] == channel }
        .sortedWith(compareBy<TaskSnapshot>({ if (it.state == Constants.TASK_WAITING) 0 else 1 }, { -it.updated }))

/** 会话流底部 (输入坞上方) 的审批卡; 点卡头或 "告诉它怎么做…" 进工作台。 */
@Composable
internal fun TaskApproval(chat: ChatModel, task: TaskSnapshot, onOpen: () -> Unit, modifier: Modifier = Modifier) {
    val a = task.approval(chat.feed.pending[task.id]) ?: return
    ChatApprovalCard(a, { chat.pick(task, it) }, modifier, onTell = if (task.prompt?.allowText == true) onOpen else null, onOpen = onOpen)
}

private fun elapsed(from: Long, now: Long): String {
    val m = ((now - from) / MINUTE_MS).coerceAtLeast(0)
    return if (m < HOUR_MIN) "已运行 $m 分" else "已运行 ${m / HOUR_MIN} 小时 ${m % HOUR_MIN} 分"
}

private fun stateLabel(s: String): String = when (s) {
    Constants.TASK_RUNNING -> "运行中"
    Constants.TASK_WAITING -> "等你确认"
    Constants.TASK_DONE -> "已完成"
    Constants.TASK_FAILED -> "出错"
    Constants.TASK_CANCELLED -> "已停止"
    else -> s
}

private fun iconOf(kind: String): String = when (kind) {
    "create" -> "plus"
    "say" -> "message-circle"
    "wait" -> "clock"
    "approve", "reject" -> "circle-check"
    "done" -> "check"
    else -> "activity"
}

/** 任务日志里程碑 (GET api/v1/tasks/{id} 的 log): 一条一行, 文字没有就写类型。 */
private fun milestones(body: JSONObject?): List<BenchEvent> {
    val log = body?.optJSONArray("log") ?: return emptyList()
    return (0 until log.length()).mapNotNull { log.optJSONObject(it) }.mapIndexed { i, o ->
        val kind = o.optString("kind")
        BenchEvent("$i", iconOf(kind), o.optString("text").ifEmpty { kind }.lines().first(), hhmm(o.optLong("ts")))
    }
}

/**
 * 交互 Agent 任务的工作台 (S05 降级): 读数 = 状态 + 进度 + 已运行时长; "过程" = 任务日志里程碑; 当前步 = step;
 * 没有计划, 用量, 改动。等你批准时卡在读数下; 底部坞插话 = 回复这个任务; [停止] = cancel。
 */
@Composable
internal fun TaskBench(chat: ChatModel, taskId: String, onBack: () -> Unit) {
    val task = chat.feed.tasks[taskId]
    BackHandler(onBack = onBack)
    LaunchedEffect(task == null) { if (task == null) onBack() }
    task ?: return
    val context = LocalContext.current
    val events by produceState(emptyList<BenchEvent>(), taskId, task.updated) {
        value = withContext(Dispatchers.IO) { milestones(Api.call(context, GET, listOf(Constants.TASKS_PATH, taskId)).body) }
    }
    var draft by remember(taskId) { mutableStateOf("") }
    val now = System.currentTimeMillis()
    val readouts = listOfNotNull(stateLabel(task.state), task.progress?.let { "${(it * PERCENT).toInt()}%" }, elapsed(task.created, now))
    val data = AgentBenchData(
        title = "${task.who().name} · ${task.title}", running = task.state in ACTIVE, readouts = readouts,
        events = events, step = task.step.orEmpty(),
    )
    AgentBench(
        data, onBack,
        onStop = { chat.feed.act(task.id, ACT_CANCEL, null, true) },
        stopTitle = "停止 ${task.who().name} 的任务 \"${task.title}\"?",
        top = { task.approval(chat.feed.pending[task.id])?.let { a -> ChatApprovalCard(a, { chat.pick(task, it) }) } },
        bottom = {
            if (task.state in ACTIVE) ChatComposer(draft, { draft = it }, {
                val t = draft.trim()
                if (t.isNotEmpty() && chat.feed.act(task.id, Constants.ACT_REPLY, null, false, t)) draft = ""
            }, placeholder = "插话: 发给这个任务")
        },
    )
}
