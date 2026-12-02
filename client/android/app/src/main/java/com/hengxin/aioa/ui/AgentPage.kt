package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AnimatedItems
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.ConfirmDialog
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.StatTile
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.proto.TaskSnapshot

private val ACTIVE = setOf(Constants.TASK_WAITING, Constants.TASK_RUNNING)

/**
 * Agent 页 (一级栏 "Agent", 即 agent harness, #139 #144): 电脑上 Codex, Claude Code 这类交互式 CLI 的任务,
 * 等待确认在最上, 然后是运行中, 最后是已结束的任务, 卡片上直接批准 / 拒绝; 接入的电脑在顶部。
 * hxoa 插件的工作区与 worker 在资源页 (#206, 与电脑端一致)。
 */
@Composable
fun AgentPage(chat: ChatModel) {
    val feed = chat.feed
    val answer = rememberAnswer(chat)
    val state = layerState(chat.online, feed.loaded, feed.updatedAt)
    val all = feed.tasks.values.sortedWith(compareBy<TaskSnapshot>({ rank(it.state) }, { -it.updated }))
    val c = Aioa.colors
    PageColumn(Tab.AGENT.label) {
        feed.notice?.let { text ->
            ListGroup {
                HomeRow("提示", lead = { Glyph("bell", c.warning) }, end = { Chip("知道了", false) { feed.dismissNotice() } }) { Paragraph(text, c.text, 14) }
            }
        }
        if (!feed.v1 && feed.loaded) {
            ListGroup { Box(Modifier.padding(16.dp)) { StateBody(CardState.Empty, "服务端还没有升级到 v1 协议, 暂时看不到 ${Constants.HARNESS} 任务", emptyIcon = "server") {} } }
            return@PageColumn
        }
        val active = all.filter { it.state in ACTIVE }
        val ended = all.filter { it.state !in ACTIVE }
        // 概况三格 (#230): 等我确认 (有就用警告色圆点), 运行中, 已结束
        val waiting = active.count { it.state == Constants.TASK_WAITING }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            StatTile("bell", "$waiting", "等我确认", Modifier.weight(1f), dot = if (waiting > 0) c.warning else null)
            StatTile("activity", "${active.size - waiting}", "运行中", Modifier.weight(1f))
            StatTile("circle-check", "${ended.size}", "已结束", Modifier.weight(1f))
        }
        // 接入的电脑: 一行一台, 右边在线状态
        if (feed.agents.isNotEmpty()) {
            Column {
                SectionTitle("电脑", feed.agents.count { it.online })
                ListGroup {
                    feed.agents.forEachIndexed { i, a ->
                        HomeRow(a.name, divider = i > 0, lead = { Glyph("monitor") }, end = { SoftTag(if (a.online) "在线" else "离线", if (a.online) c.success else c.textSecondary) })
                    }
                }
            }
        }
        SectionTitle("进行中", active.size, strong = waiting > 0)
        if (active.isEmpty() || state != CardState.Ready) {
            ListGroup { Box(Modifier.padding(16.dp)) { StateBody(if (state == CardState.Ready) CardState.Empty else state, "没有进行中的任务") {} } }
        }
        AnimatedItems(active, { it.id }) { task -> TaskCard(task.toCard(feed.pending[task.id]), stateOf(state), onOption = { answer(task, it) }) }
        if (ended.isNotEmpty()) SectionTitle("已结束", ended.size)
        AnimatedItems(ended, { it.id }) { task -> TaskCard(task.toCard(null), stateOf(state)) }
    }
}

// 过期时任务卡变淡并标注, 其他非正常状态已在列表顶部提示, 卡片本身照常显示
private fun stateOf(page: CardState): CardState = if (page is CardState.Stale) page else CardState.Ready

private fun rank(state: String): Int = when (state) {
    Constants.TASK_WAITING -> 0
    Constants.TASK_RUNNING -> 1
    else -> 2
}

/** 回答等待确认的任务; 危险操作先弹二次确认, 确认后带 confirm 提交。 */
@Composable
fun rememberAnswer(chat: ChatModel): (TaskSnapshot, TaskOption) -> Unit {
    var asking by remember { mutableStateOf<Pair<TaskSnapshot, TaskOption>?>(null) }
    val ask = asking
    ConfirmDialog(
        open = ask != null,
        title = "确认执行?",
        description = ask?.let { (task, option) -> "${task.title}: ${option.label}。这会触发真实操作。" }.orEmpty(),
        confirmLabel = ask?.second?.label.orEmpty(),
        tone = ConfirmTone.Destructive,
        onConfirm = { ask?.let { (task, option) -> chat.answer(task, option, confirm = true) } },
        onDismiss = { asking = null },
    )
    return { task, option ->
        val danger = task.prompt?.danger == true || option.style == ButtonStyle.Danger
        if (danger) asking = task to option else chat.answer(task, option, confirm = false)
    }
}
