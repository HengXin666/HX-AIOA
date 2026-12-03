// HX-UI: 无对应件。Agent 工作台 (布局 v2 S05): 工作轨点开的整屏, 读数行 + 计划 / 过程 / 改动三段 + 当前工具调用井 + 插话坞。
// 只对有过程数据的会话画全版 (Agent GUI 会话); 交互 Agent 任务没有计划, 用量, 改动, 降级为进度 + 当前步 + 里程碑。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val TOOL_LINES = 6
private const val TOOL_SP = 12
private const val DONE_ALPHA = .6f
private const val SEG_PLAN = "plan"
private const val SEG_LOG = "log"
private const val SEG_DIFF = "diff"
private const val SEP = " · "
private val PLAN_ROW = 44.dp
private val LOG_ROW = 40.dp

/** 计划条目的状态: ✓ 完成 / ● 进行 / ○ 待做。 */
enum class BenchStepState { Done, Doing, Todo }

@Immutable
data class BenchStep(val text: String, val state: BenchStepState)

/** 过程时间线的一行: 工具调用 (类型 + 标题 + 耗时) 或 Agent 消息 / 里程碑。 */
@Immutable
data class BenchEvent(val id: String, val icon: String, val title: String, val meta: String = "")

/** 改动的一个文件: 名字 + 增删行数。 */
@Immutable
data class BenchChange(val path: String, val added: Int, val removed: Int)

/** 当前工具调用: 类型 + 标题, 最近几行输出; running 时转圈。 */
@Immutable
data class BenchTool(val kind: String, val title: String, val output: String, val running: Boolean)

/**
 * 工作台的数据。readouts 是读数行 (状态, 分支, 上下文 / 进度, 已运行时长), usage 是用量行 (没有就空);
 * plan / changes 为 null 表示这类会话没有这段 (任务版), 不画对应分段; step 是任务版的当前步文字。
 */
@Immutable
data class AgentBenchData(
    val title: String,
    val running: Boolean,
    val readouts: List<String>,
    val usage: String = "",
    val plan: List<BenchStep>? = null,
    val events: List<BenchEvent> = emptyList(),
    val changes: List<BenchChange>? = null,
    val tool: BenchTool? = null,
    val step: String = "",
)

/**
 * 工作台整屏。onStop 非空时右上有 [停止] (danger), 点后确认 stopTitle; top 放在读数下 (等你批准的审批卡),
 * bottom 是底部坞 (插话 = 发给这个会话)。
 */
@Composable
fun AgentBench(
    data: AgentBenchData,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    onStop: (suspend () -> Unit)? = null,
    stopTitle: String = "停止这个会话?",
    top: @Composable ColumnScope.() -> Unit = {},
    bottom: @Composable () -> Unit = {},
) {
    val c = Aioa.colors
    var stopping by remember { mutableStateOf(false) }
    val segs = buildList {
        data.plan?.let { p -> add(TabItem(SEG_PLAN, "计划 ${p.count { it.state == BenchStepState.Done }}/${p.size}")) }
        add(TabItem(SEG_LOG, "过程"))
        data.changes?.let { ch -> add(TabItem(SEG_DIFF, "改动 +${ch.sumOf { it.added }} −${ch.sumOf { it.removed }}")) }
    }
    var seg by rememberSaveable { mutableStateOf(segs.first().id) }
    val cur = segs.firstOrNull { it.id == seg }?.id ?: segs.first().id
    Column(modifier.fillMaxSize().background(c.page)) {
        PageBar(data.title, onBack, actions = {
            if (onStop != null && data.running) HxButton("停止", { stopping = true }, Modifier.padding(end = 4.dp), HxButtonVariant.Destructive, HxButtonSize.Sm)
        })
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = PAGE_MARGIN), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Readouts(data)
            top()
            if (segs.size > 1) Tabs(segs, cur, { seg = it })
            when (cur) {
                SEG_PLAN -> PlanList(data.plan.orEmpty())
                SEG_DIFF -> ChangeList(data.changes.orEmpty())
                else -> EventList(data.events, data.step)
            }
            data.tool?.let { ToolWell(it) }
        }
        bottom()
    }
    if (onStop != null) ConfirmDialog(stopping, stopTitle, onConfirm = { onStop() }, onDismiss = { stopping = false }, confirmLabel = "停止", tone = ConfirmTone.Destructive)
}

@Composable
private fun Readouts(d: AgentBenchData) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(Modifier.heightIn(min = 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (d.running) LiveDot(c.success, 4.dp) else Box(Modifier.size(8.dp).clip(CircleShape).background(c.border))
            Text(d.readouts.joinToString(SEP), c.textSecondary, 12)
        }
        if (d.usage.isNotEmpty()) Text(d.usage, c.textSecondary, 12, Modifier.heightIn(min = 20.dp))
    }
}

@Composable
private fun PlanList(plan: List<BenchStep>) {
    val c = Aioa.colors
    ListGroup {
        plan.forEachIndexed { i, s ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = PLAN_ROW).padding(horizontal = 14.dp).alpha(if (s.state == BenchStepState.Done) DONE_ALPHA else 1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                when (s.state) {
                    BenchStepState.Done -> Icon("check", c.text, 16.dp)
                    BenchStepState.Doing -> Icon("circle-dot", c.accent, 16.dp)
                    BenchStepState.Todo -> Box(Modifier.padding(2.dp).size(12.dp).border(1.5.dp, c.textSecondary, CircleShape))
                }
                Text(s.text, c.text, 15, Modifier.weight(1f), weight = if (s.state == BenchStepState.Doing) FontWeight.Medium else FontWeight.Normal)
            }
            if (i < plan.size - 1) Box(Modifier.fillMaxWidth().padding(start = 40.dp).height(0.5.dp).background(c.border))
        }
        if (plan.isEmpty()) Text("还没有计划", c.textSecondary, 13, Modifier.padding(14.dp))
    }
}

@Composable
private fun EventList(events: List<BenchEvent>, step: String) {
    val c = Aioa.colors
    if (step.isNotEmpty()) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon("circle-dot", c.accent, 16.dp)
        Text("当前: $step", c.text, 13, Modifier.weight(1f), maxLines = 2)
    }
    ListGroup {
        events.forEachIndexed { i, e ->
            HomeRow(e.title, divider = i > 0, lead = { Glyph(e.icon) }, end = if (e.meta.isEmpty()) null else ({ Text(e.meta, c.textSecondary, 12) }))
        }
        if (events.isEmpty()) Text("还没有过程记录", c.textSecondary, 13, Modifier.padding(14.dp).heightIn(min = LOG_ROW))
    }
}

@Composable
private fun ChangeList(changes: List<BenchChange>) {
    val c = Aioa.colors
    ListGroup {
        changes.forEachIndexed { i, f ->
            HomeRow(f.path.substringAfterLast('/'), sub = f.path.substringBeforeLast('/', ""), divider = i > 0, lead = { Glyph("file-text") }, end = {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("+${f.added}", c.success, 12)
                    Text("−${f.removed}", c.danger, 12)
                }
            })
        }
        if (changes.isEmpty()) Text("没有改动", c.textSecondary, 13, Modifier.padding(14.dp))
    }
}

@Composable
private fun ToolWell(t: BenchTool) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().wellSkin(RoundedCornerShape(AioaShape.control)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("terminal", c.textSecondary, 14.dp)
            Text(listOf(t.kind, t.title).filter { it.isNotEmpty() }.joinToString(SEP), c.text, 13, Modifier.weight(1f), weight = FontWeight.Medium)
            if (t.running) Spinner(14.dp, c.textSecondary)
        }
        val tail = t.output.trimEnd().lines().takeLast(TOOL_LINES).joinToString("\n")
        if (tail.isNotEmpty()) BasicText(tail, style = TextStyle(color = c.textSecondary, fontSize = TOOL_SP.sp, fontFamily = FontFamily.Monospace, lineHeight = (TOOL_SP * 1.45f).sp))
    }
}
