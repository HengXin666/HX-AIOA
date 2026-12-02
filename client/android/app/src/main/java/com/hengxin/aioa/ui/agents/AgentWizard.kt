package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.Constants
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.Onboard
import kotlinx.coroutines.launch

private const val STEPS = 3
private const val NAME_MAX = 40
// 向导弹窗: 最高 680, 外边距 16, 内边距 20 (同 kit ConfirmDialog 的卡)
private val WIZARD_MAX = 680.dp
private const val STEP_SP = 18
private const val LABEL_SP = 13
private const val HINT_SP = 12

/** 表单里的小标题 (Field 的 label 同一档)。 */
@Composable
internal fun FormLabel(text: String) = Text(text, Aioa.colors.textSecondary, LABEL_SP, weight = FontWeight.Medium)

/** 名字 + 可读的群, 接入向导第一步和编辑共用: kit Field, 可多选的 Chip, 下面一行说明。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AgentForm(model: ChatModel, group: String, name: String, setName: (String) -> Unit, reads: Set<String>, setReads: (Set<String>) -> Unit) {
    val groups = remember { model.groups.rows().map { it.key }.filter { it != MessageDb.MEMO_GROUP } }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Field(name, { setName(it.take(NAME_MAX)) }, Modifier.fillMaxWidth(), label = "叫什么")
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

/** 接入向导: 1 名字与可读群, 2 任务 (定时由 Agent 按 skill 自适应, #161), 3 发给 Agent 并等它报到。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun AgentWizard(model: ChatModel, group: String, close: () -> Unit) {
    val dir = model.groups.directory
    val scope = rememberCoroutineScope()
    val c = Aioa.colors
    var step by remember { mutableStateOf(1) }
    var name by remember { mutableStateOf("") }
    var reads by remember { mutableStateOf(setOf(group)) }
    var template by remember { mutableStateOf<TaskTemplate?>(null) }
    var task by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf(MODE_FULL) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf<Onboard?>(null) }
    // 居中弹窗, 点外面和返回键都不关 (#201): 第三步的密钥只显示这一次, 误触就丢了
    Dialog(onDismissRequest = {}, properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false, usePlatformDefaultWidth = false)) {
        Column(
            Modifier.padding(16.dp).fillMaxWidth().heightIn(max = WIZARD_MAX).clip(RoundedCornerShape(AioaShape.dialog)).background(c.popover)
                .verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("接入${Constants.CLOUD_AGENT} · 第 $step / $STEPS 步", c.textSecondary, LABEL_SP)
            when (step) {
                1 -> {
                    Text("叫什么, 能读哪些群", c.text, STEP_SP, weight = FontWeight.SemiBold)
                    AgentForm(model, group, name, { name = it }, reads, { reads = it })
                }
                2 -> {
                    Text("让它做什么", c.text, STEP_SP, weight = FontWeight.SemiBold)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        TASK_TEMPLATES.forEach { t ->
                            Chip(t.label, template == t) {
                                template = t
                                task = t.task
                            }
                        }
                    }
                    Field(task, { task = it }, Modifier.fillMaxWidth(), label = "任务 (可以留空, 之后在群里跟它说)", singleLine = false, minLines = 3)
                    TaskGuide(mode == MODE_FULL)
                    ModePicker(mode) { mode = it }
                }
                else -> done?.let { SendPane(model, group, name, it) }
            }
            error?.let { Paragraph(it, c.danger, HINT_SP) }
            // 底部按钮: 左边次要 (上一步, 取消), 右边主按钮
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (step == 2) HxButton("上一步", { step = 1 }, variant = HxButtonVariant.Ghost)
                if (step < STEPS) HxButton("取消", close, variant = HxButtonVariant.Ghost, enabled = !busy)
                Spacer(Modifier.weight(1f))
                when (step) {
                    1 -> HxButton("下一步", { step = 2 }, enabled = name.isNotBlank())
                    2 -> HxButton(if (busy) "正在生成..." else "生成接入语", {
                        busy = true
                        error = null
                        scope.launch {
                            dir.addAgent(group, name.trim(), reads.toList(), task = task.takeIf { it.isNotBlank() }, mode = mode)
                                .onSuccess { OneTimePrompts.put(it); done = it; step = 3 }
                                .onFailure { error = it.message }
                            busy = false
                        }
                    }, enabled = !busy, loading = busy)
                    else -> HxButton("完成", close)
                }
            }
        }
    }
}
