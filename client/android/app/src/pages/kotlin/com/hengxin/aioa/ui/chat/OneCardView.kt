package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.border
import com.hengxin.aioa.proto.MentionDelivery
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ExtLinkHit
import com.hengxin.aioa.kit.ExtLinkInfo
import com.hengxin.aioa.kit.ExtLinkKind
import com.hengxin.aioa.kit.ExtLinkLook
import com.hengxin.aioa.kit.ExtLinkText
import com.hengxin.aioa.kit.KitExtLink
import com.hengxin.aioa.kit.KitTopicRef
import com.hengxin.aioa.kit.LocalChatMenu
import com.hengxin.aioa.kit.TopicRefInfo
import com.hengxin.aioa.kit.TopicRefLook
import com.hengxin.aioa.kit.TopicRefStatus
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Card
import com.hengxin.hxui.Icon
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

// #2340 一件事一张卡 二版 (主人: "我要看到对话过程啊" / "等你确认这个 UI 太长了"): 锚消息下面一张卡:
// 卡头: 每个 Agent 头像 + 名字 + 状态胶囊 (等你确认 琥珀, 出错 红), 右端时间与整卡收起; 出错时卡头下一行人话 + 再 @;
// 对话: Agent 的回复, Agent 派 Agent (@ 胶囊), 人的补充, 按时间穿插, 各自头像 + 名字 + 时间, 正文整段不折不截 (主人: 普通聊天内容不许折叠);
// 产出链接胶囊 (kit 链接 / 议题胶囊); 系统 N 条 (投递 / 重试, 回执, 插件) 默认收起; 看完整对话 ›。只画 OneCards.view 给的字段, 只依赖 kit 与本包

/** 生效的群流排法 (外观 → 群流, OneCards.FLOW_*): App 根上按 AppearancePrefs.chatFlow 给, 默认一件事一张卡 (#2340 主人定版)。 */
val LocalChatFlow = staticCompositionLocalOf { OneCards.FLOW_DEFAULT }

/** 头像由调用方画 (App 走 agentKitFace / 成员头像, 截图走 KitAvatar): id, 名字, 尺寸。 */
typealias OneCardFace = @Composable (String, String, Dp) -> Unit

/** 对话气泡正文的 testTag (截图测试核对正文没有被截断)。 */
const val ONE_CARD_BUBBLE_TAG = "onecard.bubble"

private val HEAD_FACE = 18.dp
private val BUBBLE_FACE = 22.dp
private val BUBBLE_INDENT = 30.dp
private val PROC_TIME = 40.dp
private val DELTA_CORNER = 12.dp
private val CHIP_H = 22.dp
private val DELTA_TITLE_MAX = 230.dp
private const val NAME_SP = 13
private const val SMALL_SP = 12
private const val BODY_SP = 14

fun cardTone(s: CardState): KitTone = when (s) {
    CardState.Run -> KitTone.Primary
    // 确认中 (#2403) 仍在跑 (呼吸), 用提醒色与 进行中 分开 (同 Web Badge warning)
    CardState.Check -> KitTone.Warning
    CardState.Done -> KitTone.Success
    CardState.Error -> KitTone.Danger
    CardState.Wait -> KitTone.Warning
}

/** 状态标签: 进行中与确认中呼吸 (同 Web Badge live)。 */
@Composable
fun CardStateTag(s: CardState, label: String = s.text) {
    val t = cardTone(s)
    KitTagChip(KitTag(label, t, live = s == CardState.Run || s == CardState.Check), t.color(Aioa.colors.accent))
}

private fun hm(ts: Long): String = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(ts))

/** 产出胶囊: PR / issue 走 kit 外部链接胶囊, 议题#号 走 kit 议题胶囊 (同正文里的样子)。 */
@Composable
private fun RefChip(r: OneCards.RefChip, onTopic: (Long) -> Unit) {
    val c = Aioa.colors
    val uri = LocalUriHandler.current
    val style = TextStyle(fontSize = BODY_SP.sp)
    Box(Modifier.height(CHIP_H).width(IntrinsicSize.Max)) {
        when (r.kind) {
            OneCards.RefKind.Topic -> KitTopicRef(TopicRefInfo(r.num, "", "", TopicRefStatus.Open), style, c.text, { onTopic(r.num) }, look = TopicRefLook.Compact)
            else -> {
                val pr = r.kind == OneCards.RefKind.Pr
                val info = ExtLinkInfo(r.url.orEmpty(), if (pr) ExtLinkKind.GhPr else ExtLinkKind.GhIssue, "${if (pr) "PR" else "issue"} #${r.num}")
                KitExtLink(ExtLinkHit(info), null, style, c.text, { r.url?.let { runCatching { uri.openUri(it) } } }, look = ExtLinkLook.Compact, card = false)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RefChips(refs: List<OneCards.RefChip>, onTopic: (Long) -> Unit) {
    if (refs.isEmpty()) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) { refs.forEach { RefChip(it, onTopic) } }
}

/** 卡头: 每个 Agent 头像 + 名字 + 状态胶囊; 点名字看它的完整对话。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Heads(lines: List<CardLine>, face: OneCardFace, onOpen: ((CardLine) -> Unit)?, modifier: Modifier) {
    val c = Aioa.colors
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        lines.forEach { l ->
            Row(
                (if (onOpen != null) Modifier.pointerTap { onOpen(l) } else Modifier),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                face(l.id, l.name, HEAD_FACE)
                Text(l.name, c.text, NAME_SP, weight = FontWeight.Medium)
                CardStateTag(l.state)
            }
        }
    }
}

/**
 * 一条对话: 头像 + 名字 (+ 补充 / 派活) + 时间, 下面整段正文 (开头的 @ 画成胶囊); 不设行数上限。
 * msg 是这条在群里的消息 (#2394 议题#35510): 长按弹它自己的消息菜单 (同普通消息, 回复引用的就是它), 不给 (截图) 就不接长按。
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Bubble(e: ConvEntry, face: OneCardFace, msg: ChatMsg? = null) {
    val c = Aioa.colors
    val menu = LocalChatMenu.current
    val hold = if (menu != null && msg != null) Modifier.onGloballyPositioned { menu.place(msg, it) }.pointerInput(msg.id) { detectTapGestures(onLongPress = { menu.open(msg) }) } else Modifier
    Column(hold, verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            face(e.id, e.who, BUBBLE_FACE)
            Text(e.who, c.text, NAME_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium, maxLines = 1)
            if (e.kind != ConvKind.Reply) KitTagChip(KitTag(e.kind.text, if (e.kind == ConvKind.Add) KitTone.Muted else KitTone.Primary), if (e.kind == ConvKind.Add) c.textSecondary else c.accent)
            Text(hm(e.at), c.textSecondary, SMALL_SP)
        }
        Column(Modifier.padding(start = BUBBLE_INDENT), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (e.to.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                e.to.forEach { KitTagChip(KitTag("@$it", KitTone.Primary), c.accent) }
            }
            if (e.text.isNotEmpty()) ExtLinkText(e.text, TextStyle(fontSize = BODY_SP.sp, lineHeight = 21.sp), c.text, modifier = Modifier.fillMaxWidth().testTag(ONE_CARD_BUBBLE_TAG))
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
            Text(p.text, if (p.tone == ProcTone.Danger) c.danger else c.textSecondary, SMALL_SP, maxLines = Int.MAX_VALUE)
        }
    }
}

/**
 * 锚消息下面的那张卡 (切点 OneCards.POINT, 预览期; core 是 OneCards.rows / view): v 由调用方按锚的投递状态与本群 presence 算好;
 * onRetry 把那位 Agent 放进输入框再 @ 一次; onRelink 是接入失效那条的 重接 (#2415, 给 null 仍是 再 @); onOpenConv 打开那位 Agent 的完整对话 (App 走临时对话窗口 AgentChatSheet, 给 null 不出入口);
 * systemExtra 是插件挂在锚下面的东西 (自动分类的评审件这类), 收在系统里; systemOpen / open 只给截图 (系统展开, 整卡收起)。
 */
@Composable
fun OneCardView(
    v: CardView,
    now: Long,
    face: OneCardFace,
    onRetry: (CardRetry) -> Unit,
    modifier: Modifier = Modifier,
    onOpenConv: ((CardLine) -> Unit)? = null,
    onTopic: (Long) -> Unit = {},
    systemOpen: Boolean = false,
    open: Boolean = true,
    systemExtra: (@Composable () -> Unit)? = null,
    // 对话里每条在群里的消息 (按 seq), 给了气泡才能长按出菜单 (#2394)
    msgOf: (Long) -> ChatMsg? = { null },
    onRelink: ((MentionDelivery) -> Unit)? = null,
) = Point(OneCards.POINT) {
    val c = Aioa.colors
    var shown by remember { mutableStateOf(open) }
    Card(modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Heads(v.lines, face, onOpenConv, Modifier.weight(1f))
                Row(Modifier.pointerTap { shown = !shown }.padding(top = 1.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(Topics.ago(v.lines.maxOfOrNull { it.at } ?: now, now), c.textSecondary, SMALL_SP)
                    Icon(if (shown) "chevron-up" else "chevron-down", c.textSecondary, 14.dp)
                }
            }
            // 出错: 卡头下一行人话 (系统提示, 一行) + 再 @
            v.error?.let { e ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Icon("alert-triangle", c.danger, 12.dp)
                    Text(e.text, c.danger, SMALL_SP, Modifier.weight(1f), maxLines = 1)
                    val relink = e.relink
                    if (relink != null && onRelink != null) Text(MentionDelivery.RELINK_ACTION, c.accent, SMALL_SP, Modifier.pointerTap { onRelink(relink) }.padding(horizontal = 4.dp, vertical = 2.dp), weight = FontWeight.Medium)
                    else Text("再 @", c.accent, SMALL_SP, Modifier.pointerTap { onRetry(e.retry) }.padding(horizontal = 4.dp, vertical = 2.dp), weight = FontWeight.Medium)
                }
            }
            if (shown) {
                v.conversation.forEach { Bubble(it, face, msgOf(it.seq)) }
                // 在做: presence 的此刻 (不是聊天内容)
                v.lines.filter { it.summaryKind == SummaryKind.Doing }.forEach { l ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        CardStateTag(if (l.state == CardState.Check) CardState.Check else CardState.Run, SummaryKind.Doing.text)
                        Text("${l.name}: ${l.summary}", c.textSecondary, SMALL_SP, Modifier.weight(1f), maxLines = Int.MAX_VALUE)
                    }
                }
                RefChips(OneCards.refChips(v.refs), onTopic)
                // 系统 N 条 › (小字一行, 点开才看): 只有它和整卡能收起, 对话不折
                if (v.system.isNotEmpty() || systemExtra != null) {
                    var sys by remember { mutableStateOf(systemOpen) }
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(Modifier.pointerTap { sys = !sys }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("系统 ${v.system.size} 条", c.textSecondary, SMALL_SP)
                            Icon(if (sys) "chevron-down" else "chevron-right", c.textSecondary, 12.dp)
                        }
                        if (sys) Column(Modifier.padding(start = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            v.system.forEach { ProcRow(it) }
                            systemExtra?.invoke()
                        }
                    }
                }
                onOpenConv?.let { go -> v.lines.firstOrNull()?.let { first ->
                    Row(Modifier.pointerTap { go(first) }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        // 同 Web FOOT_BTN (text-sem-text-muted): 次要色, 亮色下不再是主色深块字 (#2340 主人: 看完整对话亮色主题颜色修正)
                        Text("看完整对话", c.textSecondary, SMALL_SP)
                        Icon("chevron-right", c.textSecondary, 12.dp)
                    }
                } }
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

/** 议题变化一行 (#2340): 议题胶囊 (kit, #号 + 名字, 截名字不截号) · 旧状态 → 新状态 + 产出链接胶囊 + 时间 + 进入议题 ›; 目标 / 现在整段只在议题页。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TopicDeltaRow(d: TopicDelta, now: Long, onOpen: () -> Unit, modifier: Modifier = Modifier, onTopic: (Long) -> Unit = {}) = Point(OneCards.POINT) {
    val c = Aioa.colors
    val t = d.topic
    val status = when (t.status) { TopicStatus.Done -> TopicRefStatus.Done; TopicStatus.Dropped -> TopicRefStatus.Dropped; else -> TopicRefStatus.Open }
    FlowRow(
        modifier.fillMaxWidth().border(1.dp, c.border, RoundedCornerShape(DELTA_CORNER)).padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.height(CHIP_H).widthIn(max = DELTA_TITLE_MAX).width(IntrinsicSize.Max)) {
            KitTopicRef(TopicRefInfo(t.id, t.room, t.title, status, t.tag), TextStyle(fontSize = BODY_SP.sp), c.text, onOpen, look = TopicRefLook.Pill)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            d.from?.let {
                Word(it, old = true)
                Icon("chevron-right", c.textSecondary, 12.dp)
            }
            Word(d.to)
        }
        OneCards.refChips((t.links.flatMap { listOf(it.label, it.url) } + listOf(t.card.conclusion ?: "", t.card.now ?: "")).joinToString("\n"), t.id).forEach { RefChip(it, onTopic) }
        Row(Modifier.pointerTap(onOpen), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(Topics.ago(d.m.ts, now), c.textSecondary, SMALL_SP)
            // 同 Web 议题变化一行的 进入议题 (text-info)
            Text("进入议题", c.info, SMALL_SP, weight = FontWeight.Medium)
            Icon("chevron-right", c.info, 12.dp)
        }
    }
}
