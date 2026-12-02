package com.hengxin.aioa.ui.agents

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.Onboard

private val BOX = RoundedCornerShape(AioaShape.control)
// 命令块: 等宽 12, 行高 17, 自动换行 (接入语多是长句)
private const val CODE_SP = 12
private const val CODE_LINE = 17
private const val HINT_SP = 12
private const val KEY_SHOWN = 8
private const val COMMAND_MARK = "hxaioa"
// 接入语的步骤行 "1. 装命令行 (...): <命令>", 命令在第一个 ": " 之后 (#165)
private val STEP = Regex("""^\d+\. .*?: (.+)$""")

/** 接入语里能直接在终端跑的命令: 步骤行冒号后面以 mkdir 或 hxaioa 开头的那部分。 */
internal fun commandsOf(prompt: String): String = prompt.lines().mapNotNull { l ->
    val cmd = (STEP.find(l)?.groupValues?.get(1) ?: l).trim()
    cmd.takeIf { it.startsWith(COMMAND_MARK) || it.startsWith("mkdir") }
}.joinToString("\n")

/** 接入语里密钥打码, 只留前几位。 */
private fun masked(text: String, key: String): String =
    if (key.isEmpty()) text else text.replace(key, key.take(KEY_SHOWN) + "••••••")

/**
 * 第三步: 命令放上面一键复制, 整段接入语折叠在下面; 密钥默认打码。
 * 底部实时显示它报到没有: 群资料里这把 key 的 joined 出现且不再 pending 就算接上了。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SendPane(model: ChatModel, group: String, name: String, ob: Onboard) {
    val clipboard = LocalClipboardManager.current
    val c = Aioa.colors
    var showKey by remember { mutableStateOf(false) }
    var showAll by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf<String?>(null) }
    val commands = commandsOf(ob.prompt)
    // 仅推送 (#168) 也要装命令行与 skill (#201), 命令区照常显示, 只是等的是第一次推送
    val push = ob.agent.mode == MODE_PUSH
    val live = model.groups.directory.metas[group]?.agents?.firstOrNull { it.keyId == ob.agent.keyId }
    val joined = live?.joined != null && live.pending != true
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("发给 $name", c.text, 18, weight = FontWeight.SemiBold)
        Paragraph(if (push) "整段接入语发给它, 它用自己的定时跑任务, 第一次推送成功就算接入。密钥只显示这一次。" else "把整段接入语发给它最省事; 你自己在电脑上跑也行, 就复制下面三行命令。密钥只显示这一次。", c.textSecondary, HINT_SP)
        TaskHint(ob.prompt)
        if (commands.isNotEmpty()) Code(if (showKey) commands else masked(commands, ob.key))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("复制接入语", { clipboard.setText(AnnotatedString(ob.prompt)); copied = "已复制接入语" }, icon = "copy")
            if (commands.isNotEmpty()) HxButton("只复制命令", { clipboard.setText(AnnotatedString(commands)); copied = "已复制命令" }, variant = HxButtonVariant.Secondary)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            HxButton(if (showKey) "隐藏密钥" else "显示密钥", { showKey = !showKey }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
            HxButton("只复制密钥", { clipboard.setText(AnnotatedString(ob.key)); copied = "已复制密钥" }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
            HxButton(if (showAll) "收起接入语" else "看整段接入语", { showAll = !showAll }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm)
        }
        if (showAll) Code(if (showKey) ob.prompt else masked(ob.prompt, ob.key))
        copied?.let { Text(it, c.success, HINT_SP) }
        // 报到状态: 一行分组卡片, 圆点 + 一句话
        ListGroup {
            HomeRow(
                if (joined) "$name 已接入, 可以关掉了" else if (push) "等 $name 第一次推送…" else "等待 $name 报到…",
                lead = { StatusDot(if (joined) AgentState.LISTENING else AgentState.WAITING) },
            )
        }
        NextSteps(name, push)
    }
}

@Composable
private fun Code(text: String) {
    val c = Aioa.colors
    BasicText(
        text,
        Modifier.fillMaxWidth().clip(BOX).background(c.surfaceAlt).padding(12.dp),
        style = TextStyle(color = c.text, fontFamily = FontFamily.Monospace, fontSize = CODE_SP.sp, lineHeight = CODE_LINE.sp),
    )
}
