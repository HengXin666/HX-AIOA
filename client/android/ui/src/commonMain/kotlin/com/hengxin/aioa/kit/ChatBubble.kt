// HX-UI: 无对应件。聊天线程里的一行, 琉璃气泡 (形状与配色在 LiuliChat.kt, 正文排版在 LiuliInline.kt): 连发成组, 头像在组首顶端, 名字与标签在它右边同一行 (气泡外, 组首上方); Agent 也是气泡, 状态写在气泡里。
package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.StartOffset
import androidx.compose.animation.core.StartOffsetType
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

// bubbles.css 490-496 网格: 头像 32 + 间距 8 + 气泡; 尾巴 (外露 9) 伸进这 8 里
val CHAT_AVATAR = 32.dp
private val AVATAR_GAP = 8.dp
/** 气泡排法下气泡到行边的距离 (头像 + 间距): 气泡下一行 (表情, 投递状态) 按它对齐气泡, 同 Web。 */
val CHAT_BUBBLE_INDENT = CHAT_AVATAR + AVATAR_GAP
/** 具名切点 (#661, 同协议 POINT_MESSAGE_MENTION): 气泡正文里按消息 mentions (msg.at) 整段高亮 @; core: LiuliText 的 parseInline。 */
const val POINT_MESSAGE_MENTION = "ui.chat.message.mention"
private val BUBBLE_MAX = 264.dp
private val AGENT_MAX = 300.dp
// bubbles.css 105-110, 970: 正文 14, 行高 1.45
private const val BODY_SP = 14
private const val SENDING_ALPHA = .85f
private const val CURSOR_MS = 1000

val Who.isMe: Boolean get() = kind == WhoKind.Me

/** 头像: 圆形, Agent 认品牌, 其余 (人, 认不出的 Agent) 画中性人形; 有照片由 ChatRoomHandler.avatar 换画法。点按缩一下弹回。onLongClick: 长按 (群聊里 @TA)。 */
@Composable
fun ChatAvatar(who: Who, size: Dp = CHAT_AVATAR, onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null) {
    val scope = rememberCoroutineScope()
    val pop = remember { Animatable(1f) }
    val motion = LocalChatMotion.current
    Box(
        Modifier.size(size).graphicsLayer { scaleX = pop.value; scaleY = pop.value }.clip(CircleShape)
            .pointerInput(onClick, onLongClick) {
                detectTapGestures(onLongPress = onLongClick?.let { l -> { l() } }) {
                    if (motion != ChatMotion.Off) scope.launch { pop.animateTo(.86f, HxMotion.press()); pop.animateTo(1f, HxMotion.bouncy()) }
                    onClick?.invoke()
                }
            },
    ) { KitAvatar(who.id, size, fallbackFace(who)) }
}


/**
 * 名字行, 在气泡外, 与头像顶端对齐: TIM "名称与标签置于气泡外" (bubbles.css 1139-1150: 单行不换行, 下边距 4), 名字色照 markdown.css 第三色 12 / 500;
 * 身份标签 (群主 / 管理员 / Agent) 是同排的小块, 按身份分色。左缘与气泡左缘对齐, 长名字截断, 标签不被挤掉。
 */
@Composable
private fun NameLine(who: Who, lc: LiuliChatColors, max: Dp) {
    Row(Modifier.widthIn(max = max).padding(bottom = LiuliBubble.nameGap), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(who.name, lc.name, LiuliBubble.NAME_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
        who.role?.let { RoleTag(it, lc) }
    }
}

/** 身份标签 (群主 / 管理员 / Agent): 名字旁同排的小块, 按身份分色; 两种排法共用。 */
@Composable
internal fun RoleTag(r: String, lc: LiuliChatColors) {
    val (bg, fg) = lc.tag(r)
    Box(Modifier.height(LiuliBubble.tagHeight).clip(RoundedCornerShape(LiuliBubble.tagRadius)).background(bg).padding(horizontal = LiuliBubble.tagPad), contentAlignment = Alignment.Center) {
        Text(r, fg, LiuliBubble.TAG_SP, weight = FontWeight.Medium)
    }
}

/** 正文字样: 14 / 行高 1.45 (bubbles.css §4)。 */
@Composable
internal fun bodyStyle(fg: Color) = TextStyle(color = fg, fontSize = BODY_SP.sp, fontFamily = LocalFonts.current.text, letterSpacing = AppleType.tracking(BODY_SP).em, lineHeight = (BODY_SP * 1.45f).sp)

/**
 * 一条消息 (人或 Agent), 琉璃气泡 (bubbles.css §9 §18): group 是它在连发组里的位置; 名字与身份标签在气泡外, 组首与单条的气泡上方一行 (自己与 names = false 的单聊不显示), 气泡里只有正文,
 * 头像只在组首与单条, 贴行顶 (同 QQ / 微信 / Discord), 自己的在右; 组首与单条在头像一侧顶上接尾巴, 同组后几条缩进到同一列。enter: 级联入场的序号 (null 不播, [liuliMsgEnter])。
 * held = 长按菜单正开在这条上 (气泡微微抬起)。content: 插件自定义的正文 (工具卡片, 附件), 有就代替默认文字。me: 自己的名字 (认 @我)。
 */
@Composable
fun ChatMessage(
    msg: ChatMsg,
    group: ChatGroup = ChatGroup.Single,
    enter: Int? = null,
    names: Boolean = true,
    me: String? = null,
    quote: ChatMsg? = null,
    status: AgentStatus? = null,
    flash: Int = 0,
    held: Boolean = false,
    onLongPress: () -> Unit = {},
    onPlaced: (LayoutCoordinates) -> Unit = {},
    onQuote: () -> Unit = {},
    onAvatar: () -> Unit = {},
    onRetry: () -> Unit = {},
    content: (@Composable (fg: Color) -> Unit)? = null,
    onAvatarLong: (() -> Unit)? = null,
    face: (@Composable (Dp) -> Unit)? = null,
) {
    // Multica 排法 (#797, 外观 → 聊天样式, 可选; 默认 QQ 见下): 不套气泡, 所有人靠左, 画法在 ChatFlat.kt
    // 静排法 (#2559, 新稿 v5): 群聊套静皮时, 人是气泡, Agent 的回答不套气泡, 画法在 ChatStillRow.kt
    if (LocalStillRoom.current) return StillMessage(msg, group.showsName, me, quote, status, onLongPress, onPlaced, onQuote, onAvatar, onRetry, content, onAvatarLong, face)
    if (LocalChatLook.current == ChatLook.Multica) {
        FlatMessage(msg, group.showsName, enter, me, quote, status, flash, held, onLongPress, onPlaced, onQuote, onAvatar, onRetry, content, onAvatarLong, face)
        return
    }
    val c = Aioa.colors
    val lc = liuliChatColors()
    val mine = msg.who.isMe
    val agent = msg.who.kind == WhoKind.Agent
    val motion = LocalChatMotion.current
    val scope = rememberCoroutineScope()
    val press = remember { Animatable(1f) }
    // 定位到这条 (点了引用跳过来): 气泡轻轻弹一下 (不描光圈)
    LaunchedEffect(flash) { if (flash > 0 && motion != ChatMotion.Off) { press.animateTo(1.04f, HxMotion.press()); press.animateTo(1f, HxMotion.bouncy()) } }
    val phase = status?.phase ?: AgentPhase.Done
    val busy = agent && msg.streaming && phase !is AgentPhase.Done && phase !is AgentPhase.Failed
    val lift by animateFloatAsState(if (held && motion != ChatMotion.Off) 1.03f else 1f, HxMotion.snappy())
    val shape = remember(group, mine) { LiuliBubbleShape(group, mine) }
    val inner = remember(group, mine) { LiuliBubbleClip(group, mine) }
    val mat = liuliBubbleMaterial(mine)
    val bg = mat.bg
    val fg = mat.fg
    val link = mat.link
    val max = if (agent) AGENT_MAX else BUBBLE_MAX
    val bare = msg.bare || msg.card
    val avatar: @Composable () -> Unit = { FaceSlot(msg.who, group.showsAvatar, busy, face, onAvatar, onAvatarLong) }
    Row(
        Modifier.fillMaxWidth().padding(top = if (group.showsName) LiuliBubble.groupGap else LiuliBubble.rowGap).liuliMsgEnter(enter, mine),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Top,
    ) {
        if (!mine) { avatar(); Spacer(Modifier.width(AVATAR_GAP)) }
        Column(Modifier.weight(1f, fill = false)) {
            if (!mine && names && group.showsName) NameLine(msg.who, lc, max)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (mine && msg.state == SendState.Failed) { FailMark(onRetry); Spacer(Modifier.width(8.dp)) }
                Column(
                    Modifier.widthIn(max = max)
                        .onGloballyPositioned(onPlaced)
                        .graphicsLayer { scaleX = press.value * lift; scaleY = press.value * lift; transformOrigin = if (mine) TransformOrigin(1f, 0f) else TransformOrigin(0f, 0f) }
                        .alpha(if (msg.state == SendState.Sending) SENDING_ALPHA else 1f)
                        .then(if (bare) Modifier else Modifier.dropShadow(shape, LiuliBubble.shadow).background(bg, shape).clip(inner))
                        .pointerInput(msg.id) {
                            detectTapGestures(
                                onPress = {
                                    if (motion != ChatMotion.Off) scope.launch { press.animateTo(.97f, HxMotion.press()) }
                                    tryAwaitRelease()
                                    if (motion != ChatMotion.Off) scope.launch { press.animateTo(1f, HxMotion.snappy()) }
                                },
                                onLongPress = { onLongPress() },
                            )
                        }
                        .then(if (bare) Modifier else Modifier.padding(horizontal = LiuliBubble.padH, vertical = LiuliBubble.padV)),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (!msg.card) quote?.let { QuoteLine(it, fg, mine, onQuote, if (msg.quote?.whole == true) Int.MAX_VALUE else 1) }
                        val body = content != null || msg.text.isNotEmpty()
                        if (agent && !body && status != null) AgentStatusLine(phase, status.batch, fg)
                        when {
                            // 回合卡把引用画进卡顶: 只留发起人 (卡头已写回的那句), 点按同样跳回原消息
                            content != null && msg.card -> CompositionLocalProvider(LocalChatQuote provides quote?.let { q -> @Composable { QuoteLine(q.copy(text = ""), fg, false, onQuote) } }) { content(fg) }
                            content != null -> content(fg)
                            msg.text.isEmpty() -> Unit
                            busy && phase is AgentPhase.Writing -> StreamText(msg.text, fg, true)
                            msg.at.isNotEmpty() -> Point(POINT_MESSAGE_MENTION) { LiuliText(msg.text, bodyStyle(fg), fg, link, mat.tint, me, max - LiuliBubble.padH * 2, msg.at) }
                            else -> LiuliText(msg.text, bodyStyle(fg), fg, link, mat.tint, me, max - LiuliBubble.padH * 2)
                        }
                        // 写到一半又去读文件 / 跑工具: 状态挂在正文下面, 不把正文挤走
                        if (agent && body && busy && phase !is AgentPhase.Writing && status != null) AgentStatusLine(phase, status.batch, fg)
                    }
                }
            }
        }
        if (mine) { Spacer(Modifier.width(AVATAR_GAP)); avatar() }
    }
}

/** 回合卡 (ChatMsg.card) 的引用块: 消息行把它交给卡, 卡画在卡顶; 别处为 null。 */
val LocalChatQuote = staticCompositionLocalOf<(@Composable () -> Unit)?> { null }
private const val REPLY_TO = "回复"

/** 头像位: 组首与单条画头像, 其余留同宽的空 (气泡不左右跳); 插件给了画法 (照片) 只换画法, 点按与长按仍在这里。 */
@Composable
internal fun FaceSlot(who: Who, show: Boolean, busy: Boolean, face: (@Composable (Dp) -> Unit)?, onAvatar: () -> Unit, onAvatarLong: (() -> Unit)?, size: Dp = CHAT_AVATAR) {
    if (!show) { Spacer(Modifier.width(size)); return }
    val tap by rememberUpdatedState(onAvatar)
    // 长按头像 @ 他 (#689, 切点 ui.chat.avatar.long): 震一下再交给调用方
    val haptic = LocalHapticFeedback.current
    val held = onAvatarLong?.let { l -> { haptic.performHapticFeedback(HapticFeedbackType.LongPress); l() } }
    val long by rememberUpdatedState(held)
    Point(POINT_AVATAR_LONG) {
        when {
            face != null -> Box(Modifier.size(size).clip(CircleShape).pointerInput(who.id) { detectTapGestures(onLongPress = { long?.invoke() }) { tap() } }) { face(size) }
            else -> ChatAvatar(who, size, onClick = onAvatar, onLongClick = held)
        }
    }
}

/** 气泡里的引用 (bubbles.css §5): 左边一条 3 宽主色 72% 竖线 + 主色 9% 淡底, 名字主色 12, 摘要次要色 12 单行; 自己的浅底气泡里线, 底, 字都改用气泡文字色。点按跳回原消息。 */
@Composable
private fun QuoteLine(q: ChatMsg, fg: Color, mine: Boolean, onClick: () -> Unit, lines: Int = 1) {
    val c = Aioa.colors
    val brand = if (mine) fg else c.accent
    Column(
        Modifier.clip(RoundedCornerShape(0.dp, 6.dp, 6.dp, 0.dp)).background(brand.copy(alpha = .09f))
            .drawBehind { drawRect(brand.copy(alpha = .72f), size = Size(3.dp.toPx(), size.height)) }
            .pointerInput(q.id) { detectTapGestures { onClick() } }.padding(start = 13.dp, end = 9.dp, top = 5.dp, bottom = 5.dp),
    ) {
        Text(if (q.text.isEmpty()) "$REPLY_TO ${q.who.name}" else q.who.name, brand, 12)
        if (q.text.isNotEmpty()) Text(q.text, if (mine) fg else c.textSecondary, 12, maxLines = lines)
    }
}

/** 失败标记: 红色圆 "!", 弹入一次; 点按重发。 */
@Composable
internal fun FailMark(onRetry: () -> Unit) {
    val c = Aioa.colors
    val s = remember { Animatable(.6f) }
    LaunchedEffect(Unit) { s.animateTo(1f, HxMotion.bouncy()) }
    Box(
        Modifier.size(20.dp).graphicsLayer { scaleX = s.value; scaleY = s.value }.clip(CircleShape).background(c.danger)
            .pointerInput(Unit) { detectTapGestures { onRetry() } },
        contentAlignment = Alignment.Center,
    ) { Text("!", c.background, 12, weight = FontWeight.SemiBold) }
}

/**
 * 我方最后一条下面的状态行, 与气泡右缘对齐; indent 给了 (Multica 排法) 靠左对齐到正文左缘。
 * 时序照 motion.md 3.0 / 3.2: "发送中" 等过 200ms 还没回执才出现 (高度 smooth + 淡入), 出现后至少留 300ms 再换; 换字 crossfade; 失败立刻换。
 */
@Composable
fun SendStatusLine(state: SendState, indent: Dp? = null) {
    val c = Aioa.colors
    val shown = heldSendState(state)
    // 收起动画里还写最后一个状态
    val keep = remember { arrayOf(state) }
    if (shown != null) keep[0] = shown
    AnimatedVisibility(shown != null, enter = kitRevealIn(), exit = kitRevealOut()) {
        Row(Modifier.fillMaxWidth().padding(top = 4.dp, start = indent ?: 0.dp), horizontalArrangement = if (indent != null) Arrangement.Start else Arrangement.End) {
            AnimatedContent(shown ?: keep[0], transitionSpec = { kitSwap() using SizeTransform(clip = false) { _, _ -> HxMotion.smooth() } }, label = "send-status") { s ->
                when (s) {
                    SendState.Sending -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Spinner(10.dp, c.textSecondary) // 行本身已晚 200ms 才出现, 转圈不再另等
                        Text("发送中", c.textSecondary, 11)
                    }
                    SendState.Sent -> Text("已发送", c.textSecondary, 11)
                    SendState.Failed -> Text("发送失败, 点按 ! 重发", c.danger, 11)
                }
            }
        }
    }
}

/**
 * 状态行此刻该写的状态 (null = 不出现): 首次组合就是已发送 / 失败时直接是它 (静止画面不变);
 * 发送中按帧时间等 SPINNER_DELAY_MS 才露出, 露出后回执来了也要留够 SPINNER_HOLD_MS; 减弱时不等。
 */
@Composable
private fun heldSendState(state: SendState): SendState? {
    val still = LocalReduceMotion.current
    var shown by remember { mutableStateOf(if (state == SendState.Sending && !still) null else state) }
    var since by remember { mutableStateOf(0L) }
    LaunchedEffect(state, still) {
        when {
            still || state == SendState.Failed -> shown = state
            state == SendState.Sending -> if (shown != SendState.Sending) {
                waitFrameMs(HxMotion.SPINNER_DELAY_MS)
                shown = SendState.Sending
                since = withFrameMillis { it }
            }
            shown == SendState.Sending -> {
                waitFrameMs(HxMotion.SPINNER_HOLD_MS - (withFrameMillis { it } - since))
                shown = state
            }
            else -> shown = state
        }
    }
    return shown
}

/** 按帧时钟等 ms 毫秒 (截图场景里随虚拟时间走, 不按墙钟)。 */
private suspend fun waitFrameMs(ms: Long) {
    if (ms <= 0) return
    val start = withFrameMillis { it }
    while (withFrameMillis { it } - start < ms) Unit
}

private fun AgentPhase.label(batch: Int): String = when (this) {
    AgentPhase.Viewing -> "正在看消息"
    AgentPhase.Thinking -> "思考中"
    is AgentPhase.Reading -> if (batch > 1) "读取 $batch 个文件" else "读取 $target"
    is AgentPhase.Tool -> "执行 $name"
    is AgentPhase.Failed -> reason
    else -> ""
}

private fun AgentPhase.icon(): String = when (this) {
    AgentPhase.Viewing -> "eye"
    is AgentPhase.Reading -> "file-text"
    is AgentPhase.Tool -> "terminal"
    is AgentPhase.Failed -> "alert-triangle"
    else -> "sparkles"
}

/** Agent 状态一行 (气泡里): 图标 + 文字, 切换时旧的上移淡出新的自下淡入; 思考中与看消息的文字常驻流光 (KitGlow, 与 Web 云 Agent 的状态行同件), 执行工具带小转圈。 */
@Composable
fun AgentStatusLine(phase: AgentPhase, batch: Int, fg: Color) {
    val c = Aioa.colors
    val motion = LocalChatMotion.current
    AnimatedContent(
        phase to batch,
        transitionSpec = {
            when (motion) {
                ChatMotion.Spring -> (slideInVertically(HxMotion.snappy()) { it / 3 } + fadeIn(tween(HxMotion.CROSS_IN_MS, HxMotion.CROSS_DELAY_MS, HxMotion.easeOut))) togetherWith (slideOutVertically(HxMotion.snappy()) { -it / 3 } + fadeOut(tween(HxMotion.CROSS_OUT_MS, easing = HxMotion.easeOut)))
                ChatMotion.Soft -> kitSwap()
                ChatMotion.Off -> ContentTransform(EnterTransition.None, ExitTransition.None)
            }
        },
    ) { (p, n) ->
        val tone = if (p is AgentPhase.Failed) c.danger else fg.copy(alpha = .62f)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(p.icon(), tone, 14.dp)
            if ((p is AgentPhase.Thinking || p is AgentPhase.Viewing) && motion != ChatMotion.Off) KitGlow(trigger = KitGlowTrigger.Always, look = KitGlowLook.Ink) { Text(p.label(n), tone, 13) } else Text(p.label(n), tone, 13)
            if (p is AgentPhase.Tool) Spinner(11.dp, tone)
        }
    }
}

/**
 * 流式正文。按空行切段, 写完的段落各自一个文本块, 只有最后一段随输出重排:
 * 长回复时每次更新只重排末段, 不是整篇 (性能的主要来源)。末尾块状光标 1s 一闪。
 */
@Composable
internal fun StreamText(text: String, fg: Color, cursor: Boolean) {
    val paras = text.split("\n\n")
    val style = TextStyle(color = fg, fontSize = BODY_SP.sp, fontFamily = LocalFonts.current.text, letterSpacing = AppleType.tracking(BODY_SP).em, lineHeight = (BODY_SP * 1.45f).sp)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        paras.forEachIndexed { i, p ->
            if (i < paras.lastIndex || !cursor) BasicText(p, style = style) else StreamTail(p, style, fg)
        }
    }
}

@Composable
private fun StreamTail(p: String, style: TextStyle, fg: Color) {
    val blink by rememberInfiniteTransition().animateFloat(0f, 1f, infiniteRepeatable(tween(CURSOR_MS, easing = LinearEasing)))
    val on = blink < .5f || LocalChatMotion.current == ChatMotion.Off
    BasicText(buildAnnotatedString { append(p); withStyle(SpanStyle(color = if (on) fg else Color.Transparent)) { append(" ▍") } }, style = style)
}

/** 对方正在输入: 头像贴顶 + 名字在它右边, 下面一条单条形状的玻璃气泡 (同 [ChatMessage]), 三点错相呼吸; Multica 排法不套气泡 ([FlatTyping])。 */
@Composable
fun TypingBubble(who: Who, names: Boolean = true, face: (@Composable (Dp) -> Unit)? = null) {
    val lc = liuliChatColors()
    val mat = liuliBubbleMaterial(false)
    val t = rememberInfiniteTransition()
    val still = LocalChatMotion.current == ChatMotion.Off
    val dots: @Composable () -> Unit = {
        Row(Modifier.padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            repeat(3) { i ->
                val k by t.animateFloat(.35f, 1f, infiniteRepeatable(tween(HxMotion.BREATHE_MS / 2, easing = HxMotion.easeOut), RepeatMode.Reverse, StartOffset(i * DOT_PHASE_MS, StartOffsetType.FastForward)))
                val v = if (still) .6f else k
                Box(Modifier.offset(y = (-2).dp * (v - .35f) / .65f).size(6.dp).alpha(v).clip(CircleShape).background(mat.fg.copy(alpha = .7f)))
            }
        }
    }
    if (LocalChatLook.current == ChatLook.Multica) { FlatTyping(who, dots, face); return }
    val shape = remember { LiuliBubbleShape(ChatGroup.Single, false) }
    Row(Modifier.fillMaxWidth().padding(top = LiuliBubble.groupGap).liuliMsgEnter(0, false), verticalAlignment = Alignment.Top) {
        TypingFace(who, face, CHAT_AVATAR)
        Spacer(Modifier.width(AVATAR_GAP))
        Column {
            if (names) NameLine(who, lc, BUBBLE_MAX)
            Column(Modifier.dropShadow(shape, LiuliBubble.shadow).background(mat.bg, shape).padding(horizontal = LiuliBubble.padH, vertical = LiuliBubble.padV)) { dots() }
        }
    }
}

/** 正在输入的头像 (#1213): 与这人消息气泡同一个画法 (App 的 ChatRoomHandler.avatar), 没给时退回 [ChatAvatar]。 */
@Composable
internal fun TypingFace(who: Who, face: (@Composable (Dp) -> Unit)?, size: Dp) {
    if (face != null) Box(Modifier.size(size).clip(CircleShape)) { face(size) } else ChatAvatar(who, size)
}

/** 时间分隔: 居中 surface-high 胶囊 + on-glass-2 字 (liuli.css 342-347 .babble), 间隔超过 5 分钟才出现。 */
@Composable
fun TimeDivider(text: String) {
    // 静排法 (#2559): 居中小灰字, 不套胶囊
    if (LocalStillRoom.current) return HxDayStamp(text, Modifier.padding(top = 14.dp))
    Box(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 6.dp), contentAlignment = Alignment.Center) { Babble(text, TIME_SP) }
}

/** 时间分隔与系统提示共用的胶囊 (liuli.css 342-347: surface-high 底 + on-glass-2 字, 不带字影)。 */
@Composable
internal fun Babble(text: String, sizeSp: Int) {
    val c = Aioa.colors
    Box(Modifier.clip(CircleShape).background(c.surfaceHigh).padding(horizontal = BABBLE_PAD_H, vertical = BABBLE_PAD_V)) { Text(text, c.textSecondary, sizeSp) }
}

private const val TIME_SP = 11
// 打字三点错相 (motion.md 3.6)
private const val DOT_PHASE_MS = 200
private val BABBLE_PAD_H = 8.dp
private val BABBLE_PAD_V = 2.dp

