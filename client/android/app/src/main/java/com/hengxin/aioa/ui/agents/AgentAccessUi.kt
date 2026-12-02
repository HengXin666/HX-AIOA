package com.hengxin.aioa.ui.agents

import com.hengxin.aioa.kit.AioaShape
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.chat.Onboard

private val CARD = RoundedCornerShape(AioaShape.control)
private const val TINT_ALPHA = 0.1f
private val FIX_TEXT = mapOf(AccessFix.PROMPT to "复制接入语", AccessFix.ROTATE to "重新接入", AccessFix.SETTINGS to "去改")

@Composable
private fun levelColor(l: AccessLevel): Color = Aioa.colors.let { c ->
    when (l) {
        AccessLevel.ERROR -> c.danger
        AccessLevel.WARNING -> c.warning
        AccessLevel.INFO -> c.accent
    }
}

/** 接入步骤条: 四步一行, 每步圆点 + 名字 + 时间或说明; 出错的那步标红。 */
@Composable
fun AccessStepsRow(steps: List<AccessStep>, now: Long) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        steps.forEachIndexed { i, s ->
            val tone = when (s.state) {
                StepState.DONE -> c.success
                StepState.CURRENT -> c.accent
                StepState.ERROR -> c.danger
                StepState.TODO -> c.textSecondary
            }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Box(Modifier.size(26.dp).clip(CircleShape).background(tone.copy(alpha = if (s.state == StepState.DONE) 1f else TINT_ALPHA)).border(2.dp, tone, CircleShape), contentAlignment = Alignment.Center) {
                    when (s.state) {
                        StepState.DONE -> Icon("check", Color.White, 14.dp)
                        StepState.ERROR -> Icon("alert-triangle", tone, 13.dp)
                        else -> Text("${i + 1}", tone, 12, weight = FontWeight.SemiBold)
                    }
                }
                Text(s.label, if (s.state == StepState.TODO) c.textSecondary else c.text, 12, weight = FontWeight.Medium)
                Text(s.at?.let { ago(it, now) } ?: s.hint, c.textSecondary, 10, maxLines = 2)
            }
        }
    }
}

/** 一条中间态: 色条卡片, 标题, 说明, 可选的处理按钮。 */
@Composable
fun AccessIssueCard(issue: AccessIssue, fix: AccessFix?, onFix: (AccessFix) -> Unit) {
    val c = Aioa.colors
    val tone = levelColor(issue.level)
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp).clip(CARD).background(tone.copy(alpha = TINT_ALPHA)).border(1.dp, tone.copy(alpha = 0.4f), CARD).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(if (issue.level == AccessLevel.INFO) "lightbulb" else "alert-triangle", tone, 15.dp)
            Text(issue.title, c.text, 14, Modifier.weight(1f), weight = FontWeight.SemiBold)
            FIX_TEXT[fix]?.let { label -> HxButton(label, { onFix(fix!!) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm) }
        }
        Text(issue.detail, c.textSecondary, 12, maxLines = 6)
    }
}

/**
 * 只显示一次的接入语 (#201): 居中弹窗, 点外面和返回键都不关, 只能点按钮关, 免得误触丢了密钥;
 * 关掉后还在 OneTimePrompts 里, 设置页 "接入" 区能再打开。
 */
@Composable
fun SendDialog(model: ChatModel, group: String, name: String, ob: Onboard, close: () -> Unit) {
    val c = Aioa.colors
    Dialog(onDismissRequest = {}, properties = DialogProperties(dismissOnBackPress = false, dismissOnClickOutside = false, usePlatformDefaultWidth = false)) {
        Column(Modifier.padding(16.dp).fillMaxWidth().heightIn(max = 640.dp).clip(RoundedCornerShape(AioaShape.dialog)).background(c.popover)) {
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(18.dp)) {
                if (ob.agent.rotated != null) Text("旧密钥已作废, 把下面的新接入语发给它才能继续工作。", c.danger, 12, maxLines = 2)
                SendPane(model, group, name, ob)
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(c.border))
            Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                HxButton("已发给它, 不再保留", { OneTimePrompts.drop(ob.agent.sourceId); close() }, variant = HxButtonVariant.Ghost)
                HxButton("关闭", close)
            }
        }
    }
}
