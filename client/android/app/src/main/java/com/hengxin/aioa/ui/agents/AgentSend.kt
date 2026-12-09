package com.hengxin.aioa.ui.agents

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.Onboard

/**
 * 重新接入 (换了密钥) 后的接入语 (#534): 任务提示 (同 Web AccessPanel), 接入语和复制, 不再分命令与密钥;
 * 底部实时显示它报到没有: 群资料里这把 key 的 joined 出现且不再 pending 就算接上了。
 */
@Composable
fun SendPane(model: ChatModel, group: String, name: String, ob: Onboard) {
    val clipboard = LocalClipboardManager.current
    val c = Aioa.colors
    val push = ob.agent.mode == MODE_PUSH
    val live = model.groups.directory.metas[group]?.agents?.firstOrNull { it.keyId == ob.agent.keyId }
    val joined = live?.joined != null && live.pending != true
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("把这句话发给 $name", c.text, 18, weight = FontWeight.SemiBold)
        TaskHint(ob.prompt)
        CodeBlock(ob.prompt, lineNumbers = false, wrap = true)
        HxButton("复制", { clipboard.setText(AnnotatedString(ob.prompt)); Capsule.show("已复制") }, icon = "copy")
        KitRowGroup {
            KitRow(
                if (joined) "$name 已接入, 可以关掉了" else if (push) "等 $name 第一次推送…" else "正在等待接入…",
                lead = { StatusDot(if (joined) AgentState.LISTENING else AgentState.WAITING) },
            )
        }
    }
}
