package com.hengxin.aioa.ui.agents

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.ClientPromptsDecode
import com.hengxin.aioa.proto.TaskHintKind

// 定时巡群的云 Agent 重新设置时的任务提示 (#161 #165); 说明块与分组同一种底 (ListGroup), 组内左右 16
private val TIP_PAD = 16.dp
private const val TIP_SP = 13

// 仅推送的接法 (#168)
const val MODE_PUSH = "push"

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
    // 没写任务时危险色只在标题上, 卡片同其余分组卡
    ListGroup {
        Column(Modifier.padding(TIP_PAD), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (fill) Text("先填任务再发", c.danger, 14, weight = FontWeight.Medium)
            Paragraph(text, c.text, TIP_SP)
        }
    }
}
