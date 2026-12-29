package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Card
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.color
import com.hengxin.hxui.pointerTap
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// #2340 一件事一张卡 (同 Web onecard/OneCard.tsx): 锚消息下面一张卡, 固定几行: 每个 Agent 一行 "谁 接了 · 状态 · 多久前" + 一句在做 / 结论;
// 产出胶囊 (PR, issue, 议题); 卡点 (只在要人出手时); 过程 N 条 (默认收起, 点开才看)。只画 OneCards.view 给的字段, 只依赖 kit 与本包: App 与截图测试画同一份

/** 生效的群流排法 (外观 → 群流, OneCards.FLOW_*): App 根上按 AppearancePrefs.chatFlow 给, 默认逐条。 */
val LocalChatFlow = staticCompositionLocalOf { OneCards.FLOW_DEFAULT }

/** Agent 头像由调用方画 (App 走 agentKitFace, 截图走 KitAvatar): id, 名字, 尺寸。 */
typealias OneCardFace = @Composable (String, String, Dp) -> Unit

private val FACE = 18.dp
// 结论 / 在做 与名字左缘对齐: 头像宽 + 间距
private val LINE_INDENT = 24.dp
private val PROC_TIME = 40.dp
private val DELTA_CORNER = 12.dp
private const val NAME_SP = 14
private const val SMALL_SP = 12
private const val BODY_SP = 14

fun cardTone(s: CardState): KitTone = when (s) {
    CardState.Run -> KitTone.Primary
    CardState.Done -> KitTone.Success
    CardState.Error -> KitTone.Danger
    CardState.Wait -> KitTone.Warning
}

/** 状态标签: 进行中呼吸 (同 Web Badge live)。 */
@Composable
fun CardStateTag(s: CardState, label: String = s.text) {
    val t = cardTone(s)
    KitTagChip(KitTag(label, t, live = s == CardState.Run), t.color(Aioa.colors.accent))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OutputChips(labels: List<String>) {
    if (labels.isEmpty()) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        labels.forEach { KitTagChip(KitTag(it, KitTone.Primary), Aioa.colors.accent) }
    }
}

private fun hm(ts: Long): String = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ts))

@Composable
private fun AgentRow(l: CardLine, now: Long, face: OneCardFace) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            face(l.id, l.name, FACE)
            Text(l.name, c.text, NAME_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
            Text(if (l.asked) "接了" else "跟进", c.textSecondary, SMALL_SP)
            CardStateTag(l.state)
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.End) { Text(Topics.ago(l.at, now), c.textSecondary, SMALL_SP) }
        }
        if (l.summary.isNotEmpty()) Row(Modifier.padding(start = LINE_INDENT), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(l.summaryKind.text, c.textSecondary, SMALL_SP, Modifier.padding(top = 1.dp))
            Text(l.summary, if (l.state == CardState.Error) c.danger else c.text, BODY_SP, Modifier.weight(1f), maxLines = 2)
        }
    }
}

@Composable
private fun ProcRow(p: ProcEntry) {
    val c = Aioa.colors
    val dot = when (p.tone) {
        ProcTone.Danger -> c.danger
        ProcTone.Success -> c.success
        else -> c.textSecondary
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
        Icon("circle-dot", dot, 10.dp, Modifier.padding(top = 3.dp))
        Text(p.at?.let(::hm) ?: "", c.textSecondary, SMALL_SP, Modifier.width(PROC_TIME))
        Text(p.kind.text, c.textSecondary, SMALL_SP)
        Column(Modifier.weight(1f)) {
            Text(p.who, c.text, SMALL_SP, weight = FontWeight.Medium)
            Text(p.text, if (p.tone == ProcTone.Danger) c.danger else c.textSecondary, SMALL_SP, maxLines = 2)
        }
    }
}

/**
 * 锚消息下面的那张卡 (切点 OneCards.POINT, 预览期; core 是 OneCards.rows / view): v 由调用方按锚的投递状态与本群 presence 算好;
 * onRetry 把那位 Agent 放进输入框再 @ 一次; processExtra 是插件挂在锚下面的东西 (自动分类的评审件这类), 收在过程里。
 */
@Composable
fun OneCardView(v: CardView, now: Long, face: OneCardFace, onRetry: (CardRetry) -> Unit, modifier: Modifier = Modifier, processExtra: (@Composable () -> Unit)? = null) = Point(OneCards.POINT) {
    Card(modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            v.lines.forEach { AgentRow(it, now, face) }
            OutputChips(OneCards.chips(v.refs))
            v.block?.let { b ->
                val wait = b.tone == BlockTone.Wait
                KitNotice(
                    b.text,
                    if (wait) KitTone.Warning else KitTone.Danger,
                    title = if (wait) "等你确认 · ${b.who}" else "卡住了",
                    icon = if (wait) "message-circle" else "alert-triangle",
                    action = b.retry?.let { r -> { HxButton("再 @ 一次", { onRetry(r) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm) } },
                )
            }
            if (v.process.isNotEmpty()) KitFold("过程", "${v.process.size} 条") {
                Column(Modifier.padding(horizontal = 14.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    v.process.forEach { ProcRow(it) }
                    processExtra?.invoke()
                }
            }
        }
    }
}

private val TOPIC_TONE = mapOf("已结" to CardState.Done, "在干" to CardState.Run, "等你确认" to CardState.Wait, OneCards.TOPIC_OPEN_WORD to CardState.Run, "待实测" to CardState.Wait, "已放弃" to CardState.Error)

// 旧状态只写字 (次要色), 新状态是状态标签; 认不出的词照写 (Web 旧状态带删除线, kit Text 没有删除线, 次要色代替)
@Composable
private fun Word(w: String, old: Boolean = false) {
    val c = Aioa.colors
    val s = TOPIC_TONE[w]
    if (old || s == null) Text(w, if (old) c.textSecondary else c.text, SMALL_SP) else CardStateTag(s, w)
}

/** 议题变化一行 (#2340): 图标 议题#号 · 旧状态 → 新状态 + 产出胶囊 + 时间 + 进入议题 ›; 目标 / 现在整段只在议题页。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TopicDeltaRow(d: TopicDelta, now: Long, onOpen: () -> Unit, modifier: Modifier = Modifier) = Point(OneCards.POINT) {
    val c = Aioa.colors
    val t = d.topic
    FlowRow(
        modifier.fillMaxWidth().border(1.dp, c.border, RoundedCornerShape(DELTA_CORNER)).padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Icon("topic", c.textSecondary, 16.dp)
        Text("议题#${t.id} ${t.title}", c.text, 13, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            d.from?.let {
                Word(it, old = true)
                Icon("chevron-right", c.textSecondary, 12.dp)
            }
            Word(d.to)
        }
        OneCards.topicChips(t).forEach { KitTagChip(KitTag(it, KitTone.Primary), c.accent) }
        Row(Modifier.pointerTap(onOpen), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(Topics.ago(d.m.ts, now), c.textSecondary, SMALL_SP)
            Text("进入议题", c.accent, SMALL_SP, weight = FontWeight.Medium)
            Icon("chevron-right", c.accent, 12.dp)
        }
    }
}
