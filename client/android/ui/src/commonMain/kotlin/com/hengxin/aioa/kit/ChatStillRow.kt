// HX-UI: 无对应件。群聊消息行的静排法 (#2559, 新稿 v5): 尺寸同 HX-UI-KT 0.7.1 的 HxMine / HxPeer / HxAnswer, 另接聊天室要的长按, 引用, 重试与自定义正文
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.hxui.*

/** 切点 (#2559): 静排法的一条消息; core 是 StillMessage (人是气泡, Agent 的回答不套气泡)。 */
const val POINT_MESSAGE_STILL = "ui.chat.message.still"

/** 静排法开关: StillChat(room = true) 里为真, ChatMessage 改走 StillMessage; 议题页与弹层只换皮, 不碰消息行。 */
val LocalStillRoom = staticCompositionLocalOf { false }

/** 消息正文的字号与行高 (sp): StillMessage 按 v5 给 (回答 15.5 / 25.1, 气泡 15 / 22.5), App 的 MarkdownText 照它画; 默认 15 / 21。 */
@Immutable
data class MessageBody(val sp: Float, val line: Float)
val LocalMessageBody = staticCompositionLocalOf { MessageBody(15f, 21f) }

// 新稿 v5 的消息尺寸 (同 HX-UI-KT MessageMetrics): 回答 15.5 / 1.62 最宽 308, 气泡 15 / 1.5 圆角 18 最宽 282, 名字 12.5, 头像 32 与正文隔 10, 消息之间 22
private const val ANSWER_SP = 15.5f
private const val ANSWER_LH = 1.62f
private const val BUBBLE_SP = 15f
private const val BUBBLE_LH = 1.5f
private const val NAME_SP = 12.5f
private const val ROLE_SP = 11.5f
private val AVATAR = 32.dp
private val AVATAR_GAP = 10.dp
private val GAP = 22.dp
// 同一人连发的后几条离上一条
private val ROW_GAP = 8.dp
// 行的左右再让 8, 加上线程的 12 即新稿的页边 20
private val SIDE = 8.dp
private val BUBBLE_MAX = 282.dp
private val WIDE_MAX = 308.dp
private val BUBBLE_RADIUS = 18.dp
private const val SENDING_ALPHA = .85f

private fun stillStyle(fg: Color, sp: Float, lh: Float) = TextStyle(color = fg, fontSize = sp.sp, lineHeight = (sp * lh).sp)

/** 名字行: 名字小灰字中粗, 身份更小的灰字跟在后面 (同 HxAnswer 的 Who)。 */
@Composable
private fun StillWho(name: String, role: String?, ink3: Color) {
    val t = buildAnnotatedString {
        append(name)
        role?.let { withStyle(SpanStyle(fontSize = ROLE_SP.sp, fontWeight = FontWeight.Normal)) { append("  $it") } }
    }
    BasicText(t, Modifier.padding(top = 2.dp, bottom = 8.dp), TextStyle(color = ink3, fontSize = NAME_SP.sp, fontWeight = FontWeight.Medium, fontFamily = LocalFonts.current.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/**
 * 一条消息的静排法 (新稿 v5): 自己的靠右次面胶囊; 别人 头像 + 名字 + 面色气泡 (浅色带发丝边); Agent 头像 + 名字 (身份小字) + 不套气泡的正文。
 * head 是连发组首 (画头像与名字), 其余缩进到同一列; 长按正文出菜单, 引用收成一行, 失败点 ! 重发, content 给了就代替默认文字。
 */
@Composable
internal fun StillMessage(
    msg: ChatMsg,
    head: Boolean,
    me: String?,
    quote: ChatMsg?,
    status: AgentStatus?,
    onLongPress: () -> Unit,
    onPlaced: (LayoutCoordinates) -> Unit,
    onQuote: () -> Unit,
    onAvatar: () -> Unit,
    onRetry: () -> Unit,
    content: (@Composable (fg: Color) -> Unit)?,
    onAvatarLong: (() -> Unit)?,
    face: (@Composable (Dp) -> Unit)?,
) = Point(POINT_MESSAGE_STILL) {
    val k = messageInk()
    val mine = msg.who.isMe
    val agent = msg.who.kind == WhoKind.Agent
    val phase = status?.phase ?: AgentPhase.Done
    val busy = agent && msg.streaming && phase !is AgentPhase.Done && phase !is AgentPhase.Failed
    val press = Modifier.onGloballyPositioned(onPlaced).pointerInput(msg.id) { detectTapGestures(onLongPress = { onLongPress() }) }
    val size = if (agent) ANSWER_SP else BUBBLE_SP
    val lh = if (agent) ANSWER_LH else BUBBLE_LH
    val body: @Composable () -> Unit = { CompositionLocalProvider(LocalMessageBody provides MessageBody(size, size * lh)) {
        when {
            content != null && msg.card -> CompositionLocalProvider(LocalChatQuote provides quote?.let { q -> @Composable { FlatQuote(q.copy(text = ""), onQuote, onLongPress) } }) { content(k.ink) }
            content != null -> content(k.ink)
            msg.text.isEmpty() -> Unit
            busy && phase is AgentPhase.Writing -> StreamText(msg.text, k.ink, true)
            msg.at.isNotEmpty() -> Point(POINT_MESSAGE_MENTION) { LiuliText(msg.text, stillStyle(k.ink, size, lh), k.ink, k.ink2, k.ink, me, WIDE_MAX, msg.at) }
            else -> LiuliText(msg.text, stillStyle(k.ink, size, lh), k.ink, k.ink2, k.ink, me, WIDE_MAX)
        }
    } }
    val top = if (head) GAP else ROW_GAP
    if (mine) {
        Row(Modifier.fillMaxWidth().padding(top = top, start = SIDE, end = SIDE), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
            if (msg.state == SendState.Failed) { FailMark(onRetry); Spacer(Modifier.width(8.dp)) }
            Column(Modifier.widthIn(max = BUBBLE_MAX).alpha(if (msg.state == SendState.Sending) SENDING_ALPHA else 1f), horizontalAlignment = Alignment.End) {
                if (!msg.card) quote?.let { FlatQuote(it, onQuote, onLongPress, if (msg.quote?.whole == true) Int.MAX_VALUE else 1) }
                if (msg.bare) Box(press) { body() } else Box(press.clip(RoundedCornerShape(BUBBLE_RADIUS)).background(k.surface2).padding(horizontal = 14.dp, vertical = 10.dp)) { body() }
            }
        }
        return@Point
    }
    Row(Modifier.fillMaxWidth().padding(top = top, start = SIDE, end = SIDE), horizontalArrangement = Arrangement.spacedBy(AVATAR_GAP)) {
        FaceSlot(msg.who, head, busy, face, onAvatar, onAvatarLong, AVATAR)
        // 自带外框的 (议题条, 派活进度卡: ChatMsg.bare) 不再套气泡, 同 Agent 回答占满宽, 议题条标题不被气泡宽截短
        val wide = agent || msg.bare
        Column(Modifier.weight(1f, fill = wide).widthIn(max = if (wide) WIDE_MAX else BUBBLE_MAX)) {
            if (head) StillWho(msg.who.name, msg.who.role, k.ink3)
            if (!msg.card) quote?.let { FlatQuote(it, onQuote, onLongPress, if (msg.quote?.whole == true) Int.MAX_VALUE else 1) }
            if (agent && content == null && msg.text.isEmpty() && status != null) AgentStatusLine(phase, status.batch, k.ink2)
            if (wide) Box(press.fillMaxWidth()) { body() }
            else {
                val shape = RoundedCornerShape(BUBBLE_RADIUS)
                Box(press.clip(shape).background(k.surface).then(if (!k.dark) Modifier.border(1.dp, k.line, shape) else Modifier).padding(horizontal = 14.dp, vertical = 10.dp)) { body() }
            }
            if (agent && busy && phase !is AgentPhase.Writing && status != null && (content != null || msg.text.isNotEmpty())) AgentStatusLine(phase, status.batch, k.ink2)
        }
    }
}
