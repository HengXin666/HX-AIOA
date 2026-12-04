// HX-UI: 无对应件。聊天线程里的一行, 琉璃气泡 (形状与配色在 LiuliChat.kt, 正文排版在 LiuliInline.kt): 连发成组, 头像在组首顶端, 名字与标签在它右边同一行 (气泡外, 组首上方); Agent 也是气泡, 状态写在气泡里。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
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
private val BUBBLE_MAX = 264.dp
private val AGENT_MAX = 300.dp
// bubbles.css 105-110, 970: 正文 14, 行高 1.45
private const val BODY_SP = 14
private const val SENDING_ALPHA = .85f
private const val CURSOR_MS = 1000

val Who.isMe: Boolean get() = kind == WhoKind.Me

/** 头像: 圆形淡底 + 图标或首字; 点按缩一下弹回。onLongClick: 长按 (群聊里 @TA)。 */
@Composable
fun ChatAvatar(who: Who, size: Dp = CHAT_AVATAR, onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null) {
    if (who.kind == WhoKind.Agent) {
        // Agent 用品牌头像, 认不出用吉祥物 (#256 不画通用机器人脸); 两样都没有 (画廊) 才回到轨道头像
        val brand = brandOf(who.name, who.id)
        val mascot = LocalMascot.current
        if (brand == null && mascot == null) { OrbitAvatar(who, size, running = false, onClick = onClick, onLongClick = onLongClick); return }
        Box(Modifier.size(size).pointerInput(onClick, onLongClick) { detectTapGestures(onLongPress = onLongClick?.let { l -> { l() } }) { onClick?.invoke() } }) {
            if (brand != null) BrandAvatar(brand, size) else mascot?.invoke(who.id, size)
        }
        return
    }
    val scope = rememberCoroutineScope()
    val pop = remember { Animatable(1f) }
    val motion = LocalChatMotion.current
    // 真人没给照片时用吉祥物图 (红线: 不画首字圈); 只有画廊里没有吉祥物时才回到首字
    val mascot = LocalMascot.current
    Box(
        Modifier.size(size).graphicsLayer { scaleX = pop.value; scaleY = pop.value }.clip(CircleShape).background(who.tint.copy(alpha = .22f))
            .pointerInput(onClick, onLongClick) {
                detectTapGestures(onLongPress = onLongClick?.let { l -> { l() } }) {
                    if (motion != ChatMotion.Off) scope.launch { pop.animateTo(.86f, Springs.press()); pop.animateTo(1f, Springs.bouncy()) }
                    onClick?.invoke()
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        if (mascot != null) mascot(who.id, size)
        else if (who.icon != null) Icon(who.icon, who.tint, size * .52f)
        else Text(who.name.take(1), who.tint, (size.value * .42f).toInt(), weight = FontWeight.SemiBold)
    }
}


/**
 * 名字行, 在气泡外, 与头像顶端对齐: TIM "名称与标签置于气泡外" (bubbles.css 1139-1150: 单行不换行, 下边距 4), 名字色照 markdown.css 第三色 12 / 500;
 * 身份标签 (群主 / 管理员 / Agent) 是同排的小块, 按身份分色。左缘与气泡左缘对齐, 长名字截断, 标签不被挤掉。
 */
@Composable
private fun NameLine(who: Who, lc: LiuliChatColors, max: Dp) {
    Row(Modifier.widthIn(max = max).padding(bottom = LiuliBubble.nameGap), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(who.name, lc.name, LiuliBubble.NAME_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
        who.role?.let { r ->
            val (bg, fg) = lc.tag(r)
            Box(Modifier.height(LiuliBubble.tagHeight).clip(RoundedCornerShape(LiuliBubble.tagRadius)).background(bg).padding(horizontal = LiuliBubble.tagPad), contentAlignment = Alignment.Center) {
                Text(r, fg, LiuliBubble.TAG_SP, weight = FontWeight.Medium)
            }
        }
    }
}

/** 正文字样: 14 / 行高 1.45 (bubbles.css §4)。 */
@Composable
private fun bodyStyle(fg: Color) = TextStyle(color = fg, fontSize = BODY_SP.sp, fontFamily = LocalFonts.current.text, letterSpacing = AppleType.tracking(BODY_SP).em, lineHeight = (BODY_SP * 1.45f).sp)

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
    val c = Aioa.colors
    val lc = liuliChatColors()
    val mine = msg.who.isMe
    val agent = msg.who.kind == WhoKind.Agent
    val motion = LocalChatMotion.current
    val scope = rememberCoroutineScope()
    val press = remember { Animatable(1f) }
    // 定位到这条 (点了引用跳过来): 气泡轻轻弹一下 (不描光圈)
    LaunchedEffect(flash) { if (flash > 0 && motion != ChatMotion.Off) { press.animateTo(1.04f, Springs.press()); press.animateTo(1f, Springs.bouncy()) } }
    val phase = status?.phase ?: AgentPhase.Done
    val busy = agent && msg.streaming && phase !is AgentPhase.Done && phase !is AgentPhase.Failed
    val lift by animateFloatAsState(if (held && motion != ChatMotion.Off) 1.03f else 1f, Springs.snappy())
    val shape = remember(group, mine) { LiuliBubbleShape(group, mine) }
    val inner = remember(group, mine) { LiuliBubbleClip(group, mine) }
    val mat = liuliBubbleMaterial(mine)
    val bg = mat.bg
    val fg = mat.fg
    val link = mat.link
    val max = if (agent) AGENT_MAX else BUBBLE_MAX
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
                        .dropShadow(shape, LiuliBubble.shadow)
                        .background(bg, shape)
                        .clip(inner)
                        .pointerInput(msg.id) {
                            detectTapGestures(
                                onPress = {
                                    if (motion != ChatMotion.Off) scope.launch { press.animateTo(.97f, Springs.press()) }
                                    tryAwaitRelease()
                                    if (motion != ChatMotion.Off) scope.launch { press.animateTo(1f, Springs.snappy()) }
                                },
                                onLongPress = { onLongPress() },
                            )
                        }
                        .padding(horizontal = LiuliBubble.padH, vertical = LiuliBubble.padV),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        quote?.let { QuoteLine(it, fg, mine, onQuote) }
                        val body = content != null || msg.text.isNotEmpty()
                        if (agent && !body && status != null) AgentStatusLine(phase, status.batch, fg)
                        when {
                            content != null -> content(fg)
                            msg.text.isEmpty() -> Unit
                            busy && phase is AgentPhase.Writing -> StreamText(msg.text, fg, true)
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

/** 头像位: 组首与单条画头像, 其余留同宽的空 (气泡不左右跳); 插件给了画法 (照片) 只换画法, 点按与长按仍在这里。 */
@Composable
private fun FaceSlot(who: Who, show: Boolean, busy: Boolean, face: (@Composable (Dp) -> Unit)?, onAvatar: () -> Unit, onAvatarLong: (() -> Unit)?) {
    if (!show) { Spacer(Modifier.width(CHAT_AVATAR)); return }
    val tap by rememberUpdatedState(onAvatar)
    val long by rememberUpdatedState(onAvatarLong)
    when {
        face != null -> Box(Modifier.size(CHAT_AVATAR).clip(CircleShape).pointerInput(who.id) { detectTapGestures(onLongPress = { long?.invoke() }) { tap() } }) { face(CHAT_AVATAR) }
        who.kind == WhoKind.Agent && brandOf(who.name, who.id) == null && LocalMascot.current == null -> OrbitAvatar(who, CHAT_AVATAR, busy, onAvatar, onLongClick = onAvatarLong)
        else -> ChatAvatar(who, onClick = onAvatar, onLongClick = onAvatarLong)
    }
}

/** 气泡里的引用 (bubbles.css §5): 左边一条 3 宽主色 72% 竖线 + 主色 9% 淡底, 名字主色 12, 摘要次要色 12 单行; 自己的浅底气泡里线, 底, 字都改用气泡文字色。点按跳回原消息。 */
@Composable
private fun QuoteLine(q: ChatMsg, fg: Color, mine: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    val brand = if (mine) fg else c.accent
    Column(
        Modifier.clip(RoundedCornerShape(0.dp, 6.dp, 6.dp, 0.dp)).background(brand.copy(alpha = .09f))
            .drawBehind { drawRect(brand.copy(alpha = .72f), size = Size(3.dp.toPx(), size.height)) }
            .pointerInput(q.id) { detectTapGestures { onClick() } }.padding(start = 13.dp, end = 9.dp, top = 5.dp, bottom = 5.dp),
    ) {
        Text(q.who.name, brand, 12)
        Text(q.text, if (mine) fg else c.textSecondary, 12)
    }
}

/** 失败标记: 红色圆 "!", 弹入一次; 点按重发。 */
@Composable
private fun FailMark(onRetry: () -> Unit) {
    val c = Aioa.colors
    val s = remember { Animatable(.6f) }
    LaunchedEffect(Unit) { s.animateTo(1f, Springs.bouncy()) }
    Box(
        Modifier.size(20.dp).graphicsLayer { scaleX = s.value; scaleY = s.value }.clip(CircleShape).background(c.danger)
            .pointerInput(Unit) { detectTapGestures { onRetry() } },
        contentAlignment = Alignment.Center,
    ) { Text("!", c.background, 12, weight = FontWeight.SemiBold) }
}

/** 我方最后一条下面的状态行, 与气泡右缘对齐。 */
@Composable
fun SendStatusLine(state: SendState) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.End) {
        AnimatedContent(state, transitionSpec = { fadeIn(tween(150, 50)) togetherWith fadeOut(tween(100)) }) { s ->
            when (s) {
                SendState.Sending -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    DelayedSpinner(true, 10.dp, c.textSecondary)
                    Text("发送中", c.textSecondary, 11)
                }
                SendState.Sent -> Text("已发送", c.textSecondary, 11)
                SendState.Failed -> Text("发送失败, 点按 ! 重发", c.danger, 11)
            }
        }
    }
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

/** Agent 状态一行 (气泡里): 图标 + 文字, 切换时旧的上移淡出新的自下淡入; 思考中文字上扫高光, 执行工具带小转圈。 */
@Composable
fun AgentStatusLine(phase: AgentPhase, batch: Int, fg: Color) {
    val c = Aioa.colors
    val motion = LocalChatMotion.current
    AnimatedContent(
        phase to batch,
        transitionSpec = {
            when (motion) {
                ChatMotion.Spring -> (slideInVertically(Springs.snappy()) { it / 3 } + fadeIn(tween(150, 50))) togetherWith (slideOutVertically(Springs.snappy()) { -it / 3 } + fadeOut(tween(100)))
                ChatMotion.Soft -> fadeIn(tween(150, 50)) togetherWith fadeOut(tween(100))
                ChatMotion.Off -> ContentTransform(fadeIn(tween(0)), fadeOut(tween(0)))
            }
        },
    ) { (p, n) ->
        val tone = if (p is AgentPhase.Failed) c.danger else fg.copy(alpha = .62f)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(p.icon(), tone, 14.dp)
            if ((p is AgentPhase.Thinking || p is AgentPhase.Viewing) && motion != ChatMotion.Off) ShimmerText(p.label(n), tone, fg) else Text(p.label(n), tone, 13)
            if (p is AgentPhase.Tool) Spinner(11.dp, tone)
        }
    }
}

/** 一道高光从左扫到右, 用文字的渐变画笔, 不另起一层。 */
@Composable
private fun ShimmerText(text: String, tone: Color, hi: Color) {
    val x by rememberInfiniteTransition().animateFloat(-1f, 2f, infiniteRepeatable(tween(2200, easing = LinearEasing)))
    BasicText(
        text,
        style = TextStyle(
            fontSize = 13.sp, fontFamily = LocalFonts.current.text,
            brush = Brush.horizontalGradient(0f to tone, (x - .25f).coerceIn(0f, 1f) to tone, x.coerceIn(0f, 1f) to hi, (x + .25f).coerceIn(0f, 1f) to tone, 1f to tone),
        ),
    )
}

/**
 * 流式正文。按空行切段, 写完的段落各自一个文本块, 只有最后一段随输出重排:
 * 长回复时每次更新只重排末段, 不是整篇 (性能的主要来源)。末尾块状光标 1s 一闪。
 */
@Composable
private fun StreamText(text: String, fg: Color, cursor: Boolean) {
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

/** 对方正在输入: 头像贴顶 + 名字在它右边, 下面一条单条形状的玻璃气泡 (同 [ChatMessage]), 三点错相呼吸。 */
@Composable
fun TypingBubble(who: Who, names: Boolean = true) {
    val lc = liuliChatColors()
    val mat = liuliBubbleMaterial(false)
    val t = rememberInfiniteTransition()
    val still = LocalChatMotion.current == ChatMotion.Off
    val shape = remember { LiuliBubbleShape(ChatGroup.Single, false) }
    Row(Modifier.fillMaxWidth().padding(top = LiuliBubble.groupGap).liuliMsgEnter(0, false), verticalAlignment = Alignment.Top) {
        ChatAvatar(who)
        Spacer(Modifier.width(AVATAR_GAP))
        Column {
            if (names) NameLine(who, lc, BUBBLE_MAX)
            Column(Modifier.dropShadow(shape, LiuliBubble.shadow).background(mat.bg, shape).padding(horizontal = LiuliBubble.padH, vertical = LiuliBubble.padV)) {
                Row(Modifier.padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    repeat(3) { i ->
                        val k by t.animateFloat(.35f, 1f, infiniteRepeatable(tween(600, easing = AioaMotion.easeOut), RepeatMode.Reverse, StartOffset(i * 200, StartOffsetType.FastForward)))
                        val v = if (still) .6f else k
                        Box(Modifier.offset(y = (-2).dp * (v - .35f) / .65f).size(6.dp).alpha(v).clip(CircleShape).background(mat.fg.copy(alpha = .7f)))
                    }
                }
            }
        }
    }
}

/** 时间分隔: 居中 surface-high 胶囊 + on-glass-2 字 (liuli.css 342-347 .babble), 间隔超过 5 分钟才出现。 */
@Composable
fun TimeDivider(text: String) {
    Box(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 6.dp), contentAlignment = Alignment.Center) { Babble(text, TIME_SP) }
}

/** 时间分隔与系统提示共用的胶囊 (liuli.css 342-347: surface-high 底 + on-glass-2 字, 不带字影)。 */
@Composable
internal fun Babble(text: String, sizeSp: Int) {
    val c = Aioa.colors
    Box(Modifier.clip(CircleShape).background(c.surfaceHigh).padding(horizontal = BABBLE_PAD_H, vertical = BABBLE_PAD_V)) { Text(text, c.textSecondary, sizeSp) }
}

private const val TIME_SP = 11
private val BABBLE_PAD_H = 8.dp
private val BABBLE_PAD_V = 2.dp

