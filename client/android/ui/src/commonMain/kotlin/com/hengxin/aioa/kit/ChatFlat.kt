// HX-UI: 无对应件。聊天线程里的一行, Multica 排法 (#797, 同 Web chat-view/ChatRow.tsx 的 multica 与 index.css .aioa-msg[data-chat-look="multica"]): 所有人靠左, 头像 28 与 "名字 时间" 同一行, 正文不套气泡接在名字下。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import kotlinx.coroutines.launch

/** Multica 排法的头像 (同 Web CHAT_AVATAR_PX_FLAT 28): 与 "名字 时间" 那一行同高。 */
val CHAT_AVATAR_FLAT = 28.dp
private val FLAT_GAP = 10.dp
// 行的左右内边距: 被 @ 到的淡底与左边线画在这一圈里, 平时留着不让正文左右跳
private val ROW_PAD_H = 6.dp
/** 正文的左缘 (行内边距 + 头像 + 间距, 同 Web pendingSide 的 multica): 发送状态行与别人消息下面的一行对齐到这里 (自己发的 @ 投递状态靠右, 同 Web)。 */
val CHAT_FLAT_INDENT = ROW_PAD_H + CHAT_AVATAR_FLAT + FLAT_GAP
private val ROW_PAD_V = 2.dp
private val HEAD_GAP = 10.dp
private val HIT_LINE = 2.dp
private const val HIT_BG = .09f
private const val HIT_EDGE = .7f
private const val NAME_SP = 14
private const val TIME_SP = 12
private const val QUOTE_SP = 12
private const val SENDING_ALPHA = .85f
private const val REPLY_TO = "回复"
// 剧透块的量宽上限 (LiuliText maxWidth): 正文占满行宽, 手机上不超过这么宽
private val TEXT_MAX = 340.dp

/** 这条 @ 到我 (按消息 mentions 与 @全体成员, 同 Web mentionsMe): Multica 排法整行淡警示底加左边线。 */
fun chatHitsMe(msg: ChatMsg, me: String?): Boolean =
    !msg.who.isMe && !msg.notice && parseInline(msg.text, me, msg.at).spans.any { it.mark == InlineMark.AtMe }

/**
 * 一条消息的 Multica 排法: head (组首, 同一人 5 分钟内连发只第一条) 画头像与 "名字 [身份] 时间", 其余只画正文, 缩进到名字下;
 * 自己的也靠左写名字; 引用收成一行 "↩ 回复 谁: 原文" (回合卡只留发起人, 画在卡顶); 被 @ 到整行淡警示底加左边线。长按正文出菜单, 菜单锚在正文上。
 */
@Composable
internal fun FlatMessage(
    msg: ChatMsg,
    head: Boolean,
    enter: Int?,
    me: String?,
    quote: ChatMsg?,
    status: AgentStatus?,
    flash: Int,
    held: Boolean,
    onLongPress: () -> Unit,
    onPlaced: (LayoutCoordinates) -> Unit,
    onQuote: () -> Unit,
    onAvatar: () -> Unit,
    onRetry: () -> Unit,
    content: (@Composable (fg: Color) -> Unit)?,
    onAvatarLong: (() -> Unit)?,
    face: (@Composable (Dp) -> Unit)?,
) {
    val c = Aioa.colors
    val fg = c.text
    // 不套气泡: 链接 (@别人) 用主色, 行内代码与剧透底按正文色淡出 (气泡的 tint 只按深色玻璃定)
    val link = c.accent
    val tint = c.text
    val agent = msg.who.kind == WhoKind.Agent
    val motion = LocalChatMotion.current
    val scope = rememberCoroutineScope()
    val press = remember { Animatable(1f) }
    LaunchedEffect(flash) { if (flash > 0 && motion != ChatMotion.Off) { press.animateTo(1.02f, HxMotion.press()); press.animateTo(1f, HxMotion.bouncy()) } }
    val lift by animateFloatAsState(if (held && motion != ChatMotion.Off) 1.01f else 1f, HxMotion.snappy())
    val phase = status?.phase ?: AgentPhase.Done
    val busy = agent && msg.streaming && phase !is AgentPhase.Done && phase !is AgentPhase.Failed
    val hit = remember(msg.text, msg.at, me, msg.who.id) { chatHitsMe(msg, me) }
    val warn = c.warning
    Row(
        Modifier.fillMaxWidth().padding(top = if (head) HEAD_GAP else 0.dp).liuliMsgEnter(enter, false)
            .then(if (hit) Modifier.drawBehind { drawRect(warn.copy(alpha = HIT_BG)); drawRect(warn.copy(alpha = HIT_EDGE), size = Size(HIT_LINE.toPx(), size.height)) } else Modifier)
            .padding(horizontal = ROW_PAD_H, vertical = ROW_PAD_V),
        verticalAlignment = Alignment.Top,
    ) {
        FaceSlot(msg.who, head, busy, face, onAvatar, onAvatarLong, CHAT_AVATAR_FLAT)
        Spacer(Modifier.width(FLAT_GAP))
        Column(
            Modifier.weight(1f)
                .onGloballyPositioned(onPlaced)
                .graphicsLayer { scaleX = press.value * lift; scaleY = press.value * lift; transformOrigin = TransformOrigin(0f, 0f) }
                .alpha(if (msg.state == SendState.Sending) SENDING_ALPHA else 1f)
                .pointerInput(msg.id) {
                    detectTapGestures(
                        onPress = {
                            if (motion != ChatMotion.Off) scope.launch { press.animateTo(.99f, HxMotion.press()) }
                            tryAwaitRelease()
                            if (motion != ChatMotion.Off) scope.launch { press.animateTo(1f, HxMotion.snappy()) }
                        },
                        onLongPress = { onLongPress() },
                    )
                },
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (head) FlatHead(msg.who, msg.time)
            if (!msg.card) quote?.let { FlatQuote(it, onQuote, onLongPress, if (msg.quote?.whole == true) Int.MAX_VALUE else 1) }
            val body = content != null || msg.text.isNotEmpty()
            if (agent && !body && status != null) AgentStatusLine(phase, status.batch, fg)
            Box(Modifier.fillMaxWidth()) {
                when {
                    // 回合卡: 引用交给卡画在卡顶, 只留发起人 (卡头已写这回合回的那句)
                    content != null && msg.card -> CompositionLocalProvider(LocalChatQuote provides quote?.let { q -> @Composable { FlatQuote(q.copy(text = ""), onQuote, onLongPress) } }) { content(fg) }
                    content != null -> content(fg)
                    msg.text.isEmpty() -> Unit
                    busy && phase is AgentPhase.Writing -> StreamText(msg.text, fg, true)
                    msg.at.isNotEmpty() -> Point(POINT_MESSAGE_MENTION) { LiuliText(msg.text, bodyStyle(fg), fg, link, tint, me, TEXT_MAX, msg.at) }
                    else -> LiuliText(msg.text, bodyStyle(fg), fg, link, tint, me, TEXT_MAX)
                }
            }
            if (agent && body && busy && phase !is AgentPhase.Writing && status != null) AgentStatusLine(phase, status.batch, fg)
            if (msg.who.isMe && msg.state == SendState.Failed) FailMark(onRetry)
        }
    }
}

/** 头部一行 (同 Web multica .aioa-msg-meta): 名字正文色 14 中粗, 身份标签, 时间次要色; 与 28 的头像同高。 */
@Composable
private fun FlatHead(who: Who, time: String) {
    val c = Aioa.colors
    val lc = liuliChatColors()
    Row(Modifier.height(CHAT_AVATAR_FLAT), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(who.name, c.text, NAME_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
        who.role?.let { RoleTag(it, lc) }
        if (time.isNotEmpty()) Text(time, c.textSecondary, TIME_SP)
    }
}

/** 引用收成一行 (同 Web multica .aioa-msg-quote): ↩ 回复 谁: 原文, 次要色, 左边一条边框色细线; 点按跳回原消息, 长按同正文出菜单。text 为空只写 "回复 谁"。 */
@Composable
internal fun FlatQuote(q: ChatMsg, onClick: () -> Unit, onLongPress: () -> Unit, lines: Int = 1) {
    val c = Aioa.colors
    val line = c.border
    val text = if (q.text.isEmpty()) "$REPLY_TO ${q.who.name}" else "$REPLY_TO ${q.who.name}: ${q.text.replace('\n', ' ')}"
    Row(
        Modifier.drawBehind { drawRect(line, size = Size(HIT_LINE.toPx(), size.height)) }
            .pointerInput(q.id) { detectTapGestures(onLongPress = { onLongPress() }) { onClick() } }.padding(start = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon("corner-up-left", c.textSecondary, 12.dp)
        Text(text, c.textSecondary, QUOTE_SP, maxLines = lines)
    }
}

/** Multica 排法的正在输入: 头像 28 + 名字一行, 下面三点 (不套气泡)。 */
@Composable
internal fun FlatTyping(who: Who, dots: @Composable () -> Unit, face: (@Composable (Dp) -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(top = HEAD_GAP).padding(horizontal = ROW_PAD_H, vertical = ROW_PAD_V).liuliMsgEnter(0, false), verticalAlignment = Alignment.Top) {
        TypingFace(who, face, CHAT_AVATAR_FLAT)
        Spacer(Modifier.width(FLAT_GAP))
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlatHead(who, "")
            Box(Modifier.padding(start = 2.dp)) { dots() }
        }
    }
}
