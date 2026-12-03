// HX-UI: 无对应件。审批卡 (布局 v2 S04): 先说 "会发生什么" (命令全文, 目标, 理由, 范围, 风险), 主键只 "批准一次";
// 更大的范围 (本会话都允许, 一直允许) 只在 "⋯ 更多范围" 里, 选了要二次确认。托盘, 全屏逐条, 会话流用同一件。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val CMD_SP = 13
private const val CMD_LINES = 6
private const val CMD_LINE_HEIGHT = 1.45f
private val HEAD_H = 44.dp
private val KEY_H = 44.dp
private val LABEL_W = 40.dp

/** 风险档: 高 = danger 标签, 中 = warning 标签, 低 = 次要字, 未知不画。 */
enum class ApprovalRisk(val label: String) { High("高风险"), Medium("中风险"), Low("低风险"), Unknown("") }

/** 一个可选的答复 (来源给的 options 之一)。 */
@Immutable
data class ApprovalOption(val id: String, val label: String)

/**
 * 审批卡的数据。command 是要执行的命令全文 (等宽井里, 最多 6 行, 超出 "展开"); commandNote 写在井上方
 * (命令类型, 或 "未声明命令" 时井里放的是来源的提问)。once = 主键 "批准一次", deny = [拒绝], more = 更大范围 (进 ⋯)。
 * confirmOnce: 主键也要二次确认 (高风险且来源没声明命令时)。resolved 非空 = 别处已处理, 原位变结果行。
 */
@Immutable
data class ChatApproval(
    val id: String,
    val title: String,
    val command: String,
    val who: Who? = null,
    val commandNote: String = "",
    val target: String = "",
    val why: String = "",
    val scope: String = "只这一次",
    val risk: ApprovalRisk = ApprovalRisk.Unknown,
    val once: ApprovalOption? = null,
    val deny: ApprovalOption? = null,
    val more: List<ApprovalOption> = emptyList(),
    val confirmOnce: Boolean = false,
    val resolved: String? = null,
    val busy: Boolean = false,
)

/**
 * 审批卡。onPick 收到用户最终选定的答复 (要二次确认的已确认过); onTell 非空时有 "告诉它怎么做…" (调用方开输入);
 * onOpen 非空时卡头可点 (看详情 / 进工作台)。
 */
@Composable
fun ChatApprovalCard(
    a: ChatApproval,
    onPick: (ApprovalOption) -> Unit,
    modifier: Modifier = Modifier,
    onTell: (() -> Unit)? = null,
    onOpen: (() -> Unit)? = null,
) {
    val c = Aioa.colors
    var asking by remember(a.id) { mutableStateOf<ApprovalOption?>(null) }
    var moreOpen by remember(a.id) { mutableStateOf(false) }
    Column(
        modifier.fillMaxWidth().slab(RoundedCornerShape(AioaShape.container)).padding(horizontal = 14.dp, vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ApprovalHead(a, onOpen)
        val done = a.resolved
        if (done != null) {
            Row(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon("circle-check", c.success, 16.dp)
                Text(done, c.textSecondary, 13, Modifier.weight(1f))
            }
            return@Column
        }
        CommandWell(a.command, a.commandNote)
        Fact("目标", a.target)
        Fact("理由", a.why)
        Fact("范围", a.scope)
        Row(Modifier.fillMaxWidth().heightIn(min = KEY_H), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            a.once?.let { o -> HxButton(o.label, { if (a.confirmOnce) asking = o else onPick(o) }, Modifier.weight(1f), loading = a.busy, enabled = !a.busy) }
            a.deny?.let { o -> HxButton(o.label, { onPick(o) }, Modifier.weight(1f), HxButtonVariant.Destructive, enabled = !a.busy) }
        }
        if (onTell != null || a.more.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                onTell?.let { HxButton("告诉它怎么做…", it, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm) }
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.End) {
                    if (a.more.isNotEmpty()) HxButton("更多范围", { moreOpen = !moreOpen }, variant = HxButtonVariant.Ghost, size = HxButtonSize.Sm, icon = "ellipsis")
                }
            }
        }
        // 更大范围: 不与主键同排, 选中后确认框重复命令与范围
        AnimatedVisibility(moreOpen, enter = expandVertically(Springs.smooth()) + fadeIn(tween(AioaMotion.STATE_MS)), exit = shrinkVertically(Springs.smooth()) + fadeOut(tween(AioaMotion.PRESS_MS))) {
            Column(Modifier.fillMaxWidth().padding(bottom = 10.dp).overlaySkin(RoundedCornerShape(AioaShape.menu), AioaShape.menu).padding(vertical = 4.dp)) {
                a.more.forEach { o ->
                    Row(Modifier.fillMaxWidth().heightIn(min = AioaSize.touch).pointerTap { moreOpen = false; asking = o }.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(o.label, c.text, 15, Modifier.weight(1f))
                        Icon("chevron-right", c.textSecondary, 14.dp)
                    }
                }
            }
        }
    }
    val ask = asking
    ConfirmDialog(
        open = ask != null,
        title = "${ask?.label.orEmpty()}?",
        description = listOfNotNull(
            a.command,
            a.target.ifEmpty { null }?.let { "目标: $it" },
            "范围: ${ask?.label.orEmpty()}",
        ).joinToString("\n"),
        confirmLabel = ask?.label.orEmpty(),
        tone = ConfirmTone.Destructive,
        onConfirm = { ask?.let(onPick) },
        onDismiss = { asking = null },
    )
}

@Composable
private fun ApprovalHead(a: ChatApproval, onOpen: (() -> Unit)?) {
    val c = Aioa.colors
    val tap = if (onOpen != null) Modifier.pointerTap(onOpen) else Modifier
    Row(Modifier.fillMaxWidth().heightIn(min = HEAD_H).then(tap), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (a.who != null) ChatAvatar(a.who, 24.dp) else Icon("alert-triangle", c.warning, 18.dp)
        Text(a.title, c.text, 15, Modifier.weight(1f), weight = FontWeight.SemiBold)
        when (a.risk) {
            ApprovalRisk.High -> SoftTag(a.risk.label, c.danger)
            ApprovalRisk.Medium -> SoftTag(a.risk.label, c.warning)
            ApprovalRisk.Low -> Text(a.risk.label, c.textSecondary, 12)
            ApprovalRisk.Unknown -> Unit
        }
        if (onOpen != null) Icon("chevron-right", c.textSecondary, 14.dp)
    }
}

/** 命令井: 等宽 13, 全文, 收起时最多 6 行, 被截断才给 "展开"。 */
@Composable
private fun CommandWell(command: String, note: String) {
    val c = Aioa.colors
    var open by remember(command) { mutableStateOf(false) }
    var cut by remember(command) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (note.isNotEmpty()) Text(note, c.textSecondary, 12)
        Column(Modifier.fillMaxWidth().wellSkin(RoundedCornerShape(AioaShape.control)).padding(horizontal = 12.dp, vertical = 10.dp)) {
            BasicText(
                command,
                style = TextStyle(color = c.text, fontSize = CMD_SP.sp, fontFamily = FontFamily.Monospace, lineHeight = (CMD_SP * CMD_LINE_HEIGHT).sp),
                maxLines = if (open) Int.MAX_VALUE else CMD_LINES,
                overflow = TextOverflow.Ellipsis,
                onTextLayout = { if (!open) cut = it.hasVisualOverflow },
            )
            if (cut || open) Text(if (open) "收起" else "展开", c.accent, 12, Modifier.padding(top = 6.dp).pointerTap { open = !open }, weight = FontWeight.Medium)
        }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    if (value.isEmpty()) return
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        Text(label, c.textSecondary, 12, Modifier.width(LABEL_W).padding(top = 1.dp))
        Text(value, c.text, 13, Modifier.weight(1f), maxLines = 2)
    }
}
