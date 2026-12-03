// HX-UI: 无对应件。聊天线程里的一行 (群聊): 同一人连发成组, 组首带头像与名字; 我方在右不带头像; Agent 也是气泡, 状态写在气泡里。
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
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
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

val CHAT_AVATAR = 38.dp
private val GAP = 8.dp
private val BUBBLE_R = 18.dp
// 组首气泡朝头像那一角收小, 指向说话人, 代替尾巴
private val BUBBLE_TIP = 6.dp
private val BUBBLE_MAX = 264.dp
private val AGENT_MAX = 300.dp
private const val BODY_SP = 15
private const val SENDING_ALPHA = .85f
private const val CURSOR_MS = 1000

val Who.isMe: Boolean get() = kind == WhoKind.Me

/** 我方气泡 (布局 v2 S03): 文字色实底 + 底色字 (深色浅底深字, 浅色反之), 与选中 Chip, 发送钮同一种实心件; 无边无光。 */
@Composable
private fun mineBubble(): Pair<Color, Color> = Aioa.colors.let { it.text to it.background }

/** 对方气泡: 深色 card 灰 (surface) 实底无边; 浅色同浅色卡片, 底色实底 + border 细边 (浅灰底在浅色页上看不出气泡)。 */
@Composable
private fun peerBubble(): Pair<Color, Color?> = Aioa.colors.let { if (Aioa.tokens.dark) it.surface to null else it.background to it.border }

private fun Modifier.peerSkin(bg: Color, edge: Color?, shape: Shape): Modifier =
    background(bg).then(if (edge != null) Modifier.border(1.dp, edge, shape) else Modifier)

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
        if (who.icon != null) Icon(who.icon, who.tint, size * .52f)
        else Text(who.name.take(1), who.tint, (size.value * .42f).toInt(), weight = FontWeight.SemiBold)
    }
}

/**
 * 入场, 按动效档位: 弹性 = 我方自下升起 24dp 加缩放 (起点右下), 对方从左下弹出; 柔和 = 淡入加 6dp 上移, 不缩放; 关 = 不动。
 * fresh = 刚发出 / 刚收到; 翻历史出现的行不播。
 */
@Composable
fun Modifier.chatEntrance(fresh: Boolean, mine: Boolean): Modifier {
    val motion = LocalChatMotion.current
    val play = fresh && motion != ChatMotion.Off
    val p = remember { Animatable(if (play) 0f else 1f) }
    val a = remember { Animatable(if (play) 0f else 1f) }
    LaunchedEffect(Unit) {
        if (!play) return@LaunchedEffect
        launch { a.animateTo(1f, tween(if (motion == ChatMotion.Spring) 120 else 180, easing = AioaMotion.easeOut)) }
        if (motion == ChatMotion.Spring) p.animateTo(1f, Springs.snappy()) else p.animateTo(1f, tween(220, easing = AioaMotion.easeOut))
    }
    val spring = motion == ChatMotion.Spring
    val dy = if (!spring) 6.dp else if (mine) 24.dp else 8.dp
    val from = if (!spring) 1f else if (mine) .9f else .92f
    return graphicsLayer {
        val k = p.value
        translationY = (1f - k) * dy.toPx()
        scaleX = from + (1f - from) * k
        scaleY = scaleX
        alpha = a.value
        transformOrigin = if (mine) TransformOrigin(1f, 1f) else TransformOrigin(0f, 1f)
    }
}

/** 名字行: 名字 + 角色小标签 (群主 / Agent)。 */
@Composable
private fun NameLine(who: Who) {
    val c = Aioa.colors
    Row(Modifier.padding(bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(who.name, c.textSecondary, 12)
        who.role?.let { r ->
            val agent = who.kind == WhoKind.Agent
            Box(Modifier.clip(RoundedCornerShape(4.dp)).background((if (agent) who.tint else c.textSecondary).copy(alpha = .16f)).padding(horizontal = 4.dp, vertical = 1.dp)) {
                Text(r, if (agent) who.tint else c.textSecondary, 10, weight = FontWeight.Medium)
            }
        }
    }
}

/**
 * 一条消息 (人或 Agent)。held = 长按菜单正开在这条上 (气泡微微抬起, 其余被压暗)。first = 同一人连发的组首, 只有组首带头像与名字。
 * 我方不画头像 (自己不用认自己), 气泡贴右缘。content: 插件自定义的正文 (工具卡片, Markdown, 附件), 有就代替默认文字。
 */
@Composable
fun ChatMessage(
    msg: ChatMsg,
    fresh: Boolean,
    quote: ChatMsg? = null,
    status: AgentStatus? = null,
    first: Boolean = true,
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
    val mine = msg.who.isMe
    val agent = msg.who.kind == WhoKind.Agent
    val tapFace by rememberUpdatedState(onAvatar)
    val longFace by rememberUpdatedState(onAvatarLong)
    val motion = LocalChatMotion.current
    val scope = rememberCoroutineScope()
    val press = remember { Animatable(1f) }
    val glow = remember { Animatable(0f) }
    // 定位到这条 (点了引用跳过来): 强调色描一圈, 900ms 淡掉
    LaunchedEffect(flash) { if (flash > 0) { glow.snapTo(1f); glow.animateTo(0f, tween(900, easing = AioaMotion.easeOut)) } }
    val phase = status?.phase ?: AgentPhase.Done
    val busy = agent && msg.streaming && phase !is AgentPhase.Done && phase !is AgentPhase.Failed
    val (mineBg, mineFg) = mineBubble()
    val (peerBg, peerEdge) = peerBubble()
    val lift by animateFloatAsState(if (held && motion != ChatMotion.Off) 1.03f else 1f, Springs.snappy())
    val tip = if (first) BUBBLE_TIP else BUBBLE_R
    val shape = if (mine) RoundedCornerShape(BUBBLE_R, tip, BUBBLE_R, BUBBLE_R) else RoundedCornerShape(tip, BUBBLE_R, BUBBLE_R, BUBBLE_R)
    val fg = if (mine) mineFg else c.text
    val accent = c.accent
    Row(
        Modifier.fillMaxWidth().padding(top = if (first) 10.dp else 2.dp).chatEntrance(fresh, mine),
        horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start,
    ) {
        if (!mine) {
            if (!first) Spacer(Modifier.width(CHAT_AVATAR))
            // 插件给了头像 (照片): 只换画法, 点按与长按仍在这里
            else if (face != null) Box(Modifier.size(CHAT_AVATAR).pointerInput(msg.id) { detectTapGestures(onLongPress = { longFace?.invoke() }) { tapFace() } }) { face(CHAT_AVATAR) }
            else if (agent) OrbitAvatar(msg.who, CHAT_AVATAR, busy, onAvatar, onLongClick = onAvatarLong)
            else ChatAvatar(msg.who, onClick = onAvatar, onLongClick = onAvatarLong)
            Spacer(Modifier.width(GAP))
        }
        Column(Modifier.weight(1f, fill = false), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
            if (!mine && first) NameLine(msg.who)
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (mine && msg.state == SendState.Failed) { FailMark(onRetry); Spacer(Modifier.width(8.dp)) }
                Column(
                    Modifier.widthIn(max = if (agent) AGENT_MAX else BUBBLE_MAX)
                        .onGloballyPositioned(onPlaced)
                        .graphicsLayer { scaleX = press.value * lift; scaleY = press.value * lift; transformOrigin = if (mine) TransformOrigin(1f, .5f) else TransformOrigin(0f, .5f) }
                        .alpha(if (msg.state == SendState.Sending) SENDING_ALPHA else 1f)
                        .drawWithContent {
                            val g = glow.value
                            if (g > 0f) {
                                val o = 3.dp.toPx()
                                drawRoundRect(accent.copy(alpha = .5f * g), Offset(-o, -o), Size(size.width + o * 2, size.height + o * 2), CornerRadius(BUBBLE_R.toPx() + o))
                            }
                            drawContent()
                        }
                        .clip(shape).then(if (mine) Modifier.background(mineBg) else Modifier.peerSkin(peerBg, peerEdge, shape))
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
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    quote?.let { QuoteLine(it, fg, onQuote) }
                    val body = content != null || msg.text.isNotEmpty()
                    if (agent && !body && status != null) AgentStatusLine(phase, status.batch, fg)
                    if (content != null) content(fg) else if (msg.text.isNotEmpty()) StreamText(msg.text, fg, busy && phase is AgentPhase.Writing)
                    // 写到一半又去读文件 / 跑工具: 状态挂在正文下面, 不把正文挤走
                    if (agent && body && busy && phase !is AgentPhase.Writing && status != null) AgentStatusLine(phase, status.batch, fg)
                }
            }
        }
    }
}

/** 气泡里的引用: 一道竖线 + 被回复人 + 一行原文; 点按跳回原消息。 */
@Composable
private fun QuoteLine(q: ChatMsg, fg: Color, onClick: () -> Unit) {
    Row(
        Modifier.clip(RoundedCornerShape(6.dp)).background(fg.copy(alpha = .08f)).pointerInput(q.id) { detectTapGestures { onClick() } }.padding(horizontal = 8.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(q.who.name + ":", fg.copy(alpha = .7f), 12, weight = FontWeight.Medium)
        Text(q.text, fg.copy(alpha = .6f), 12)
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

/** 对方正在输入: 头像 + 名字 + 一个小气泡里三点错相呼吸。 */
@Composable
fun TypingBubble(who: Who) {
    val c = Aioa.colors
    val t = rememberInfiniteTransition()
    val still = LocalChatMotion.current == ChatMotion.Off
    Row(Modifier.fillMaxWidth().padding(top = 10.dp).chatEntrance(true, false)) {
        ChatAvatar(who)
        Spacer(Modifier.width(GAP))
        Column {
            NameLine(who)
            val ts = RoundedCornerShape(BUBBLE_TIP, BUBBLE_R, BUBBLE_R, BUBBLE_R)
            val (pb, pe) = peerBubble()
            Row(Modifier.clip(ts).peerSkin(pb, pe, ts).padding(horizontal = 14.dp, vertical = 14.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                repeat(3) { i ->
                    val k by t.animateFloat(.35f, 1f, infiniteRepeatable(tween(600, easing = AioaMotion.easeOut), RepeatMode.Reverse, StartOffset(i * 200, StartOffsetType.FastForward)))
                    val v = if (still) .6f else k
                    Box(Modifier.offset(y = (-2).dp * (v - .35f) / .65f).size(6.dp).alpha(v).clip(CircleShape).background(c.textSecondary))
                }
            }
        }
    }
}

/** 时间分隔: 居中小字, 间隔超过 5 分钟才出现。 */
@Composable
fun TimeDivider(text: String) {
    Box(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 6.dp), contentAlignment = Alignment.Center) { Text(text, Aioa.colors.textSecondary, 11) }
}

