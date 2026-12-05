package com.hengxin.aioa.ui.agents

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.ClientPromptsDecode
import com.hengxin.aioa.proto.TaskHintKind
import com.hengxin.aioa.proto.TaskTemplate

// 接入向导第二步与接入后的引导 (#161): 任务怎么写, 定时不用选, 之后怎么继续布置
// 说明块: 与分组同一种底 (ListGroup), 组内左右 16; 醒目提示用危险色淡底
private val TIP_PAD = 16.dp
private const val TIP_SP = 13
private const val SMALL_SP = 12

/** 默认任务 (服务端下发, ClientPromptsState) 之后的 "自定义": 清空任务框自己写。 */
val TASK_CUSTOM = TaskTemplate("custom", "自定义", "")

private val TIPS = listOf(
    "什么时候算有事: 我在群里说话, 某个网页或仓库有变化, 每天固定时刻。",
    "做什么: 回答, 整理成待办, 汇总, 提醒, 去某处查一下。",
    "结果什么样: 一句结论, 清单, 带链接的简报; 要不要响铃 (需要我)。",
    "没事时怎么办: 写上 \"没有就不出声\", 最省额度也最不打扰。",
)

// 接法 (#168), 与 Web onboard-text.ts 的 MODE_CHOICES / TXT_MODE_HINT 一致
const val MODE_FULL = "full"
const val MODE_PUSH = "push"
private val MODE_CHOICES = listOf(MODE_FULL to "完整接入 (推荐)", MODE_PUSH to "仅推送")
private const val MODE_HINT = "仅推送: 装好命令行与 skill 后用它自己的定时跑任务, 有结果推到群里, 不逐条回复; 每轮先看你在群里的回话, 按你的反馈调整推送。"

/** 第二步的接法选择: 完整接入 (推荐) 或仅推送, 下面一行说明什么时候选仅推送。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ModePicker(mode: String, setMode: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FormLabel("接法")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            MODE_CHOICES.forEach { (m, label) -> Chip(label, mode == m) { setMode(m) } }
        }
        Paragraph(MODE_HINT, Aioa.colors.textSecondary, SMALL_SP)
    }
}

/** 第二步的说明区: 一段可展开的 "任务怎么写" (分组卡片, 标题行点开), 完整接入时再加定时不用选的说明。 */
@Composable
fun TaskGuide(schedule: Boolean = true) {
    val c = Aioa.colors
    var open by remember { mutableStateOf(false) }
    ListGroup {
        HomeRow("任务怎么写", end = { Text(if (open) "收起" else "看写法", c.accent, SMALL_SP) }, onClick = { open = !open })
        AnimatedVisibility(open) {
            Column(Modifier.padding(start = TIP_PAD, end = TIP_PAD, bottom = TIP_PAD), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Paragraph("像交代给同事一样, 一两句写清四件事:", c.text, TIP_SP)
                TIPS.forEachIndexed { i, t -> Paragraph("${i + 1}. $t", c.text, TIP_SP) }
                Paragraph("例: 盯着 HX-AIOA 的 issue, 有人提新 issue 时在群里发一条: 标题, 一句话说要做什么, 链接; 没有新的就不出声。", c.textSecondary, SMALL_SP)
            }
        }
    }
    if (schedule) Paragraph("多久跑一次不用选: 它按事件集中的时段自动安排 (群里有人说话的时间, 或任务要盯的来源发新内容的时间), 闲时少跑, 没事时几乎不花额度。想要固定时刻 (如每天 9 点), 写进任务或之后在群里跟它说, 它照做并替你权衡。", c.textSecondary, SMALL_SP)
}

private fun nextSteps(name: String) = listOf(
    "有事直接在群里说, 或 @$name; 它下次醒来就处理并引用回复。",
    "长期的规矩 (偏好, 格式, 什么时候提醒你) 说一次, 它会记进长期记忆。",
    "想改定时或任务, 也在群里说; 换一个 Agent 就在 Agent 设置里重新接入。",
)

// 仅推送 (#168 #201): 每轮看主人的回话按反馈调整, 不逐条回复; 改任务改它那边的定时任务
private fun pushNextSteps(name: String) = listOf(
    "$name 每轮先看你在群里的回话: 说哪类推得好它就多推, 说不要的就少推。",
    "想改任务或定时, 直接改它那边的定时任务。",
    "群的展示方式改了, 在 Agent 设置里复制新的接入语重发。",
)

/** 接上之后: 怎么继续给它布置任务。 */
@Composable
fun NextSteps(name: String, push: Boolean = false) {
    val c = Aioa.colors
    ListGroup {
        Column(Modifier.padding(TIP_PAD), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("接下来", c.text, 14, weight = FontWeight.Medium)
            (if (push) pushNextSteps(name) else nextSteps(name)).forEach { Paragraph("· $it", c.text, TIP_SP) }
        }
    }
}

/** 复制接入语前的提示: 没写任务时醒目地指到任务段, 与 Web 的 TaskHint 一致; 任务段的标题与占位由服务端下发 (#165)。 */
@Composable
fun TaskHint(prompt: String) {
    val c = Aioa.colors
    val marks = rememberClientPrompts()?.marks ?: return
    val kind = ClientPromptsDecode.hintOf(prompt, marks) ?: return
    val fill = kind == TaskHintKind.FILL
    val text = when (kind) {
        TaskHintKind.FILL -> "复制后先找到 \"${marks.mark}\" 那一段 (两条 === 线中间), 把尖括号那一行换成你的任务再发。别加在最后, 不然它会当成一句普通的话。"
        TaskHintKind.KEEP -> "它会保留原来定时任务里写的任务, 不用重写; 想换任务就在群里跟它说。"
        TaskHintKind.SET -> "任务已经写在 \"${marks.mark}\" 那一段 (两条 === 线中间), 想改就改那一段再发。"
    }
    val body = @Composable {
        Column(Modifier.padding(TIP_PAD), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (fill) Text("先填任务再发", c.danger, 14, weight = FontWeight.Medium)
            Paragraph(text, c.text, TIP_SP)
        }
    }
    // 没写任务时危险色只在标题上, 卡片同其余分组卡
    ListGroup { body() }
}
