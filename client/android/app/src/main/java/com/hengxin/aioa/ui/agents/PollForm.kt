package com.hengxin.aioa.ui.agents

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ChatModel

const val POLL_NAME_MAX = 40
private const val LABEL_SP = 13
private const val HINT_SP = 12

/** 表单里的小标题 (Field 的 label 同一档)。 */
@Composable
internal fun FormLabel(text: String) = Text(text, Aioa.colors.textSecondary, LABEL_SP, weight = FontWeight.Medium)

/** 名字 + 可读的群, Agent 设置里改它时用: kit Field, 可多选的 Chip, 下面一行说明。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AgentForm(model: ChatModel, group: String, name: String, setName: (String) -> Unit, reads: Set<String>, setReads: (Set<String>) -> Unit) {
    val groups = remember { model.groups.rows().map { it.key }.filter { it != MessageDb.MEMO_GROUP } }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(name, { setName(it.take(POLL_NAME_MAX)) }, Modifier.fillMaxWidth(), label = "叫什么")
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FormLabel("能读哪些群")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                groups.forEach { k ->
                    val label = if (k == group) "本群" else model.groups.directory.title(k)
                    Chip(label, k in reads) { setReads(if (k in reads) reads - k else reads + k) }
                }
            }
            Paragraph("不勾本群就只能发不能读, 看不到你在群里对它说的话。", Aioa.colors.textSecondary, HINT_SP)
        }
    }
}

/** 定时巡群的云 Agent 要填的 (同 Web PollDraft): 名字, 每轮任务, 接法; 可读的群就是本群。 */
data class PollDraft(val name: String = "", val task: String = "", val mode: String = MODE_FULL)

/** 定时巡群 tab (#534): 沿用原接入向导 (#161 #168) 的名字, 服务端下发的默认任务, 任务怎么写, 接法。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PollForm(d: PollDraft, set: (PollDraft) -> Unit) {
    val c = Aioa.colors
    val templates = rememberClientPrompts()?.tasks.orEmpty() + TASK_CUSTOM
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(d.name, { set(d.copy(name = it.take(POLL_NAME_MAX))) }, Modifier.fillMaxWidth(), label = "叫什么", placeholder = "如 整理员")
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FormLabel("让它做什么")
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                templates.forEach { t -> Chip(t.label, t.task.isNotEmpty() && d.task == t.task) { set(d.copy(task = t.task)) } }
            }
            ClientPromptsState.error?.let { Paragraph("默认任务没有取到: $it", c.danger, HINT_SP) }
        }
        Field(d.task, { set(d.copy(task = it)) }, Modifier.fillMaxWidth(), label = "任务 (可以留空, 之后在群里跟它说)", singleLine = false, minLines = 3)
        TaskGuide(d.mode == MODE_FULL)
        ModePicker(d.mode) { set(d.copy(mode = it)) }
    }
}
