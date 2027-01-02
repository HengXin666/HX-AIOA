// HX-UI: 无对应件。聊天线程: 倒序列表 (底部是最新), 连发成组, 时间分隔, 正在输入, 回到底部, 悬浮在消息上方的长按菜单, 标题栏。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.*
import kotlinx.coroutines.launch

private const val TYPING_SHOW_MS = 300L
private const val TYPING_HOLD_MS = 1000L
// 6 x 52dp + 边距, 在 360dp 宽的手机上仍放得下一行; 多于 6 项折成两行
private val MENU_ITEM_W = 52.dp
private const val MENU_ROW = 6
private val MENU_PAD = 6.dp

/** 桥接线程里一行的左缩进 (#861, 同 Web data-thread-block 的 ml-3.5 + pl-3): 竖线画在缩进里, 约在根头像的中线。 */
val CHAT_THREAD_INDENT = 30.dp
private val THREAD_LINE_X = 20.dp
private val THREAD_LINE_W = 2.dp
private val THREAD_GAP = 8.dp

/** 线程里的一行 (#861): 左缩进, 左边一条贯穿整行高度的竖线; 连着的几行接成一条从根引下来的线, 串结束线就断。 */
fun Modifier.threadRail(color: Color): Modifier = drawBehind {
    val x = THREAD_LINE_X.toPx()
    drawLine(color, Offset(x, 0f), Offset(x, size.height), THREAD_LINE_W.toPx())
}.padding(start = CHAT_THREAD_INDENT)

/** 长按菜单的一项; more: 收进 "更多" 里 (#530, 两端同一张表: 回复, 复制, 转发, 收藏, 多选, 撤回, 删除, 更多 (精选, 存到网盘 ...), docs/design/chat-rules.md 第 4 条)。 */
data class ChatAction(val icon: String, val label: String, val danger: Boolean = false, val more: Boolean = false, val run: () -> Unit)

/**
 * 线程。msgs 按时间正序给, 内部倒过来放进 reverseLayout 的列表 (index 0 = 最新, 贴底)。
 * 入场 (index.js llAnimateEnter): 打开会话时最新的 14 条从下往上级联浮入; 之后只有 fresh (刚发出 / 刚收到) 且停在底部时播, 翻历史出现的行不播。
 * agents: 正在回复的 Agent 消息 id -> 状态机; actions: 长按某条时菜单里有哪些项; content: 某条要自定义正文时给画法, 否则 null。
 * me: 自己的名字 (认 @我); names = false (单聊) 时气泡里不写名字。
 */
/**
 * 气泡里的子消息 (一件事一张卡里折进卡的 Agent 回复, #2394 议题#35510) 自己的长按菜单: 子消息报位置 (place) 并在长按时 open,
 * 菜单与普通消息同一个 (MessageMenu, actions 同一份, 回复引用的就是它); 不在 ChatThread 里时为 null。
 */
class ChatMenuHost(val place: (ChatMsg, LayoutCoordinates) -> Unit, val open: (ChatMsg) -> Unit)

val LocalChatMenu = staticCompositionLocalOf<ChatMenuHost?> { null }

@Composable
fun ChatThread(
    source: List<ChatMsg>,
    state: LazyListState,
    modifier: Modifier = Modifier,
    fresh: Set<String> = emptySet(),
    typing: Who? = null,
    agents: Map<String, AgentStatus> = emptyMap(),
    flash: Pair<String, Int>? = null,
    contentPadding: PaddingValues = PaddingValues(0.dp),
    actions: (ChatMsg) -> List<ChatAction> = { emptyList() },
    menuFor: String? = null,
    // 长按菜单顶上的一排 (快捷表情, #999)
    menuTop: (ChatMsg, () -> Unit) -> (@Composable () -> Unit)? = { _, _ -> null },
    onMenu: (String?) -> Unit = {},
    onQuote: (ChatMsg) -> Unit = {},
    onAvatar: (Who) -> Unit = {},
    onRetry: (ChatMsg) -> Unit = {},
    content: (ChatMsg) -> (@Composable (Color) -> Unit)? = { null },
    after: (ChatMsg) -> (@Composable () -> Unit)? = { null },
    before: (ChatMsg) -> (@Composable () -> Unit)? = { null },
    // 系统提示行可点 (#2595 议题里的线程折叠行 "打开线程"): 给了就整行可点
    onNotice: (ChatMsg) -> (() -> Unit)? = { null },
    // 挂在桥接线程里 (#861): 这一行 (含上方的开合行) 缩进并画线程竖线
    inThread: (ChatMsg) -> Boolean = { false },
    // 同一个根下前面已有别的 Agent 的一串 (#867 评审 r3): 这串上方留一道空, 竖线断开, 不读成同一串
    threadGap: (ChatMsg) -> Boolean = { false },
    // 云 Agent 回合卡移到近处 (#29821): 原位与卡之间的这条左侧串一条虚线
    turnLink: (ChatMsg) -> Boolean = { false },
    picked: Set<String>? = null,
    onPick: (ChatMsg) -> Unit = {},
    onAvatarLong: ((Who) -> Unit)? = null,
    avatar: (Who) -> @Composable (Dp) -> Unit,
    // 左滑一条过阈值 (#689, 切点 ui.chat.message.swipe); null 不能滑
    onSwipe: ((ChatMsg) -> Unit)? = null,
    me: String? = null,
    names: Boolean = true,
    unreadLine: String? = null,
) {
    // 调用方常传同一个可变列表 (SnapshotStateList): 先拍一份快照, 分组 / 时间分隔 / 列表项都按它, 不然列表在组合与测量之间变了 (发出, 收到) 下标就对不上而崩溃;
    // 同一 id 只留最后一条, LazyColumn 的 key 重复也会崩
    val msgs = source.toList().asReversed().distinctBy { it.id }.asReversed()
    val byId = msgs.associateBy { it.id }
    val lastMine = msgs.lastOrNull()?.takeIf { it.who.isMe }
    val shownTyping = rememberTyping(typing, msgs.lastOrNull())
    val motion = LocalChatMotion.current
    // 流式输出时不做位移动画: 每次长高都让上面所有消息弹一下, 看起来是被拽着走, 也白白多算
    val streaming = msgs.any { it.streaming }
    val place: FiniteAnimationSpec<IntOffset>? = if (motion == ChatMotion.Spring && !streaming) HxMotion.smooth() else null
    val out: FiniteAnimationSpec<Float>? = if (motion == ChatMotion.Off) null else HxMotion.fadeOut()
    var host by remember { mutableStateOf<LayoutCoordinates?>(null) }
    // 每条气泡最近一次的位置; 菜单打开时据此算锚点 (长按与程序打开走同一条路)
    val bubbles = remember { mutableMapOf<String, LayoutCoordinates>() }
    // 不在列表里的子消息 (卡里的气泡) 打开菜单时记下它, 菜单按它找动作与位置
    var nested by remember { mutableStateOf<ChatMsg?>(null) }
    val menuNow by rememberUpdatedState(onMenu)
    val menuHost = remember { ChatMenuHost({ m, c -> bubbles[m.id] = c }, { m -> nested = m; menuNow(m.id) }) }
    LaunchedEffect(state.isScrollInProgress) { if (state.isScrollInProgress) onMenu(null) }
    // 静排法 (#2567): 隔 30 分钟或跨天才出时间, 首条不出; 不满一屏时从顶上排
    val still = LocalStillRoom.current
    val dividers = if (still) chatDividers(msgs, STILL_GAP_MIN, first = false) else chatDividers(msgs)
    // Multica 排法 (#797): 时间写在每组头部那一行, 不再自动出居中的时间分隔, 只画插件给的 ("昨天 20:15")
    val flat = LocalChatLook.current == ChatLook.Multica
    val groups = chatGroups(msgs, dividers)
    // 打开会话 (列表从空到有) 时屏上最新的几条; 播过的不再播 (滚出去再回来的行)
    val opened = remember(msgs.isEmpty()) { msgs.takeLast(LiuliMsgMotion.MAX).asReversed().map { it.id } }
    val played = remember { HashSet<String>() }
    val atTail = state.firstVisibleItemIndex <= 1
    val freshOrder = msgs.asReversed().filter { it.id in fresh && it.id !in played }.map { it.id }
    // 不在底部时到的新消息算播过: 之后滚回底部不补播 (源码只在到达时播)
    SideEffect { if (!atTail) played += freshOrder }
    Box(modifier.fillMaxSize().onGloballyPositioned { host = it }) {
        CompositionLocalProvider(LocalChatMenu provides menuHost) {
        LazyColumn(Modifier.fillMaxSize(), state = state, reverseLayout = true, contentPadding = contentPadding, verticalArrangement = if (still) Arrangement.Top else Arrangement.Bottom) {
            if (shownTyping != null) item(key = "typing") {
                Box(Modifier.animateItem(fadeInSpec = null, placementSpec = place, fadeOutSpec = out).padding(horizontal = 12.dp)) { TypingBubble(shownTyping, names, avatar(shownTyping)) }
            }
            val rows = msgs.indices.reversed().toList()
            items(rows, key = { msgs[it].id }) { i ->
                val m = msgs[i]
                val divider = dividers.getOrNull(i)
                val enter = (opened.indexOf(m.id).takeIf { it >= 0 } ?: freshOrder.indexOf(m.id).takeIf { it >= 0 && atTail })?.takeIf { m.id !in played }
                SideEffect { played += m.id }
                val threaded = inThread(m)
                Column(Modifier.animateItem(fadeInSpec = null, placementSpec = place, fadeOutSpec = out).then(if (still && i == 0) Modifier.trimTop(19.dp) else Modifier).padding(horizontal = 12.dp)) {
                    // 未读线与时间分隔横跨整行, 不跟着线程缩进 (#867 评审 r3)
                    if (m.id == unreadLine) UnreadLine()
                    // 线程块中间不插时间分隔, 竖线从块头连到最后一段 (#877 复审, 切点 ui.chat.thread.multi)
                    val inBlock = threaded && i > 0 && inThread(msgs[i - 1])
                    val shown = (if (flat) m.divider else divider).takeUnless { inBlock }
                    if (!shown.isNullOrEmpty()) TimeDivider(shown)
                    Column(if (threaded) Modifier.threadRail(Aioa.colors.border) else if (turnLink(m)) Modifier.turnLinkRail() else Modifier) {
                    // 同一块里换回复人时留空, 空白在竖线里面, 线不断 (#877 盲审, 切点 ui.chat.thread.multi)
                    if (threaded && threadGap(m)) Spacer(Modifier.height(THREAD_GAP))
                    if (!m.notice) before(m)?.invoke()
                    // 被引用的那条没加载时用插件给的摘要画引用, 点了照样交给 onQuote (插件去翻页)
                    val quote = m.replyTo?.let { r -> byId[r] ?: m.quote?.let { q -> ChatMsg(r, Who(r, q.name, WhoKind.Person, Color.Transparent), q.text, "") } }
                    if (m.notice) NoticeLine(m.text, onNotice(m))
                    else PickRow(picked?.let { m.id in it }, { onPick(m) }) {
                        SwipeQuote(onSwipe?.takeIf { picked == null && m.state == SendState.Sent }?.let { s -> { s(m) } }) { ChatMessage(
                            m, groups.getOrElse(i) { ChatGroup.Single }, enter, names, me,
                            quote = quote,
                            status = agents[m.id],
                            flash = flash?.takeIf { it.first == m.id }?.second ?: 0,
                            held = menuFor == m.id,
                            onLongPress = { onMenu(m.id) },
                            onPlaced = { bubbles[m.id] = it },
                            onQuote = { quote?.let(onQuote) },
                            onAvatar = { onAvatar(m.who) },
                            onRetry = { onRetry(m) },
                            content = content(m),
                            onAvatarLong = onAvatarLong?.let { l -> { l(m.who) } },
                            face = avatar(m.who),
                        ) }
                    }
                    // 气泡下面一行 (自己发的 @ 的投递状态, #661), 靠气泡那一侧
                    val below = if (m.notice) null else after(m)
                    // 对齐气泡那一侧 (#999 评审, 同 Web): 气泡排法让出头像, 别人的贴气泡左缘, 自己的贴右缘; Multica 下别人的对齐到正文左缘
                    below?.let { a -> Box(Modifier.fillMaxWidth().padding(start = if (flat) CHAT_FLAT_INDENT else if (m.who.isMe) 0.dp else CHAT_BUBBLE_INDENT, end = if (!flat && m.who.isMe) CHAT_BUBBLE_INDENT else 0.dp), contentAlignment = if (m.who.isMe) Alignment.CenterEnd else Alignment.CenterStart) { a() } }
                    // 下面已有投递状态时不再叠一行 "已发送" (发送中 / 失败照常显示)
                    if (m == lastMine && picked == null && !(below != null && m.state == SendState.Sent)) SendStatusLine(m.state, CHAT_FLAT_INDENT.takeIf { flat })
                    }
                }
            }
        }
        }
        val target = menuFor?.let { id -> byId[id] ?: nested?.takeIf { it.id == id } }
        val h = host
        val b = target?.let { bubbles[it.id] }?.takeIf { it.isAttached }
        if (target != null && h != null && b != null) MessageMenu(h.localBoundingBoxOf(b, false), h.size, target.who.isMe, actions(target), menuTop(target) { onMenu(null) }) { onMenu(null) }
    }
}

/**
 * 多选中的一行: 左边勾选框, 整行点按切换勾选 (盖一层接住点按, 气泡的长按菜单与引用跳转都不触发)。
 * picked = null 不在多选, 原样画。
 */
@Composable
private fun PickRow(picked: Boolean?, onPick: () -> Unit, body: @Composable () -> Unit) {
    if (picked == null) return body()
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.padding(end = 10.dp)) { CheckBox(picked) }
        Box(Modifier.weight(1f)) {
            body()
            Box(Modifier.matchParentSize().pointerInput(Unit) { detectTapGestures { onPick() } })
        }
    }
}

private const val NOTICE_SP = 12
private const val NOTICE_LINES = 3
private const val HEADER_SP = 16

/** 系统提示行 (撤回...): 与时间分隔同一种胶囊 (liuli.css .gray-tip-message__inner.babble), 居中。 */
@Composable
private fun NoticeLine(text: String, onClick: (() -> Unit)? = null) {
    // 系统行可能较长 (额度切换, #894): 换行显示, 不截掉 "交接包已保存" 这类结尾; 多行时圆角块而不是胶囊
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().padding(vertical = 6.dp, horizontal = 24.dp), contentAlignment = Alignment.Center) {
        val tap = if (onClick != null) Modifier.kitClickable(onClick = onClick) else Modifier
        Box(Modifier.clip(RoundedCornerShape(10.dp)).background(c.surfaceHigh).then(tap).padding(horizontal = 8.dp, vertical = 2.dp)) { Text(text, if (onClick != null) c.accent else c.textSecondary, NOTICE_SP, maxLines = NOTICE_LINES) }
    }
}

/** 正在输入的去抖: 持续 300ms 才显示, 显示后至少留 1000ms; 那人的消息一到立刻换掉。 */
@Composable
private fun rememberTyping(typing: Who?, newest: ChatMsg?): Who? {
    var shown by remember { mutableStateOf<Who?>(null) }
    var since by remember { mutableStateOf(0L) }
    val replaced = newest != null && shown != null && newest.who.id == shown?.id
    LaunchedEffect(typing, replaced) {
        when {
            replaced -> shown = null
            typing != null && shown?.id != typing.id -> {
                frameDelay(TYPING_SHOW_MS)
                shown = typing
                since = withFrameMillis { it }
            }
            typing == null && shown != null -> {
                val held = withFrameMillis { it } - since
                if (held < TYPING_HOLD_MS) frameDelay(TYPING_HOLD_MS - held)
                shown = null
            }
        }
    }
    return shown
}

/**
 * 长按菜单: 被长按的气泡微微抬起 (不压暗其余画面: 压暗只能盖住线程区, 标题栏和输入栏会露出一道分界);
 * 一条玻璃工具条悬浮在气泡上方 (放不下就到下方, 都放不下压进可见区, 见 messageMenuPlace, #888), 贴气泡那一侧对齐 (end = 自己发的, #999); 一行图标加小字, 不带三角; 窄屏一行少放几项。
 * 点空白处或开始滚动即关闭。
 */
@Composable
private fun MessageMenu(anchor: Rect, host: IntSize, end: Boolean, actions: List<ChatAction>, top: (@Composable () -> Unit)?, onDismiss: () -> Unit) {
    val c = Aioa.colors
    val d = LocalDensity.current
    val motion = LocalChatMotion.current
    var size by remember { mutableStateOf(IntSize.Zero) }
    var expanded by remember { mutableStateOf(false) }
    val page = menuPage(actions, expanded) { expanded = true }
    val grow = remember { Animatable(if (motion == ChatMotion.Off) 1f else 0f) }
    LaunchedEffect(Unit) {
        when (motion) {
            ChatMotion.Spring -> grow.animateTo(1f, HxMotion.snappy())
            ChatMotion.Soft -> grow.animateTo(1f, HxMotion.fadeIn())
            ChatMotion.Off -> Unit
        }
    }
    val margin = with(d) { 10.dp.toPx() }
    val gap = with(d) { 10.dp.toPx() }
    val pad = with(d) { MENU_PAD.toPx() }
    val cols = messageMenuCols(host.width.toFloat(), with(d) { MENU_ITEM_W.toPx() }, pad, margin, MENU_ROW)
    val place = messageMenuPlace(anchor, host, size, margin, gap, end)
    val above = place.above
    val x = place.x
    val y = place.y
    Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { onDismiss() } }) {
        val shape = RoundedCornerShape(Liuli.radius)
        Column(
            Modifier.offset { IntOffset(x.toInt(), y.toInt()) }.onSizeChanged { size = it }
                .graphicsLayer {
                    alpha = if (size == IntSize.Zero) 0f else grow.value.coerceIn(0f, 1f)
                    val s = .92f + .08f * grow.value
                    scaleX = s; scaleY = s
                    translationY = (1f - grow.value) * (if (above) 8.dp.toPx() else -8.dp.toPx())
                    transformOrigin = TransformOrigin(.5f, if (above) 1f else 0f)
                }
                .liuliShadow(shape, float = true).liuli(shape).padding(horizontal = MENU_PAD, vertical = MENU_PAD),
        ) {
            if (!expanded) top?.invoke()
            page.chunked(cols).forEach { row ->
                Row {
                    row.forEach { a ->
                        val tone = if (a.danger) c.danger else c.text
                        Column(
                            Modifier.width(MENU_ITEM_W).clip(RoundedCornerShape(12.dp)).pressable { val opens = a.more && !expanded; a.run(); if (!opens) onDismiss() }.padding(vertical = 8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Icon(a.icon, tone, 19.dp)
                            Text(a.label, if (a.danger) c.danger else c.textSecondary, 10)
                        }
                    }
                }
            }
        }
    }
}

/** 打开会话时第一条未读上方的分隔线 (Web UnreadLine): 两段细线夹一行主色小字。 */
@Composable
private fun UnreadLine() {
    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Hairline(Modifier.weight(1f))
        Text(CHAT_NEW_BELOW, Aioa.colors.accent, NOTICE_SP, Modifier.padding(horizontal = 12.dp))
        Hairline(Modifier.weight(1f))
    }
}

/** 回到底部: 离底超过几屏时出现在右下, "回到最新", 有新消息时 "N 条新消息"。 */
@Composable
fun BoxScope.JumpToBottom(state: LazyListState, unread: Int, bottom: Dp) {
    val scope = rememberCoroutineScope()
    val away by remember { derivedStateOf { state.firstVisibleItemIndex > 2 } }
    JumpCapsule(away || unread > 0, Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = bottom), "chevron-down", jumpLabel(unread)) {
        scope.launch { state.animateScrollToItem(0) }
    }
}

/** 右上 "n 条未读": 未读开头不在本地 (或还没滚到) 时, 点了跳到分隔线。label 为 null 不画。 */
@Composable
fun BoxScope.JumpToUnread(label: String?, top: Dp, onClick: () -> Unit) {
    JumpCapsule(label != null, Modifier.align(Alignment.TopEnd).padding(end = 16.dp, top = top), "chevron-up", label.orEmpty(), onClick)
}

@Composable
private fun JumpCapsule(visible: Boolean, modifier: Modifier, icon: String, label: String, onClick: () -> Unit) {
    val c = Aioa.colors
    // motion.md 3.10: 出现 scale 0.9 -> 1 snappy + 从下 12dp 升起, 起点 底部中心; 退场 fadeOutFast; 字 (条数) 变化 crossfade, 胶囊宽度 snappy
    val still = LocalReduceMotion.current
    val rise = with(LocalDensity.current) { HxMotion.CARD_DROP.roundToPx() }
    val origin = TransformOrigin(.5f, 1f)
    AnimatedVisibility(
        visible, modifier,
        enter = if (still) kitPopIn() else kitPopIn(origin = origin) + slideInVertically(HxMotion.snappy()) { rise },
        exit = if (still) kitPopOut() else kitPopOut(HxMotion.POP_SCALE, origin) + slideOutVertically(HxMotion.snappy()) { rise },
    ) {
        val shape = RoundedCornerShape(percent = 50)
        Row(
            Modifier.liuliShadow(shape, float = true).liuli(shape).pressable(onClick).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(icon, c.text, 18.dp)
            AnimatedContent(label, transitionSpec = { kitSwap() using SizeTransform(clip = false) { _, _ -> HxMotion.snappy() } }, label = "jump") { t ->
                Text(t, c.text, 13, weight = FontWeight.Medium)
            }
        }
    }
}

/**
 * 标题栏 (群聊), 与首页顶栏同一套: 56dp 高, 左边 44dp 圆角方块按钮, 标题左对齐, 右上一颗描边圆钮 ([TopBarRound])。
 * 点标题 = 会话资料 (onTitle)。副标题是 "谁在做什么", 切换时上下淡入淡出, 有人在输入时用强调色。badge: 返回钮旁的别处未读数; back: 返回钮图标 (多选时 "x");
 * actions: ⋯ 左边的会话级入口 (群的 "议题 N", 议题内页的 "结议题", #833)。
 */
@Composable
fun ChatHeader(title: String, count: Int, sub: String, live: Boolean = false, onBack: () -> Unit = {}, onMore: () -> Unit = {}, badge: Int = 0, back: String = "chevron-left", onTitle: (() -> Unit)? = null, subLead: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
    // 群聊静排法 (#2567, 新稿 v5): 居中标题 + 灰副行, 不写人数
    if (LocalStillRoom.current) return StillHeader(title, sub, live, onBack, onMore, badge, back, onTitle, subLead, actions)
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().height(BAR_HEIGHT).padding(horizontal = BAR_EDGE), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.clip(RoundedCornerShape(AioaShape.control)).pressable(onBack).padding(end = if (badge > 0) 6.dp else 0.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(BAR_BUTTON), contentAlignment = Alignment.Center) { Icon(back, c.text, 22.dp) }
            // 别处的未读数: 返回钮右边一个小计数, 提示回列表还有消息
            if (badge > 0) CountChip(badge)
        }
        Column(Modifier.weight(1f).then(if (onTitle != null) Modifier.pointerTap(onTitle) else Modifier).padding(start = 2.dp)) {
            // typography.css 166-172: 16 / 500 on-glass, 人数写成 "(N)" 跟在名字后
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, c.text, HEADER_SP, Modifier.weight(1f, fill = false), weight = FontWeight.Medium)
                if (count > 0) Text("($count)", c.text, HEADER_SP, weight = FontWeight.Medium)
            }
            // 副行前可放一段 (#845: 群的 Git 仓库胶囊), 没有时版面不变
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (subLead != null) { subLead(); Spacer(Modifier.width(6.dp)) }
                AnimatedContent(sub to live, Modifier.weight(1f, fill = false), transitionSpec = { (slideInVertically(HxMotion.smooth()) { it / 2 } + fadeIn(tween(HxMotion.CROSS_IN_MS, HxMotion.CROSS_DELAY_MS, HxMotion.easeOut))) togetherWith (slideOutVertically(HxMotion.smooth()) { -it / 2 } + fadeOut(tween(HxMotion.CROSS_OUT_MS, easing = HxMotion.easeOut))) }) { (s, l) ->
                    // 状态行可能带出错原因与下一步 (#681): 放宽到两行不截原因, 行高同单行, 平时一行时版面不变
                    Text(s, if (l) c.accent else c.textSecondary, 11, maxLines = 2, tight = true)
                }
            }
        }
        actions()
        TopBarRound("ellipsis", false, "会话设置", onMore)
    }
}
// 静 (v5): 最上面一条离议题条约 11, 组首间距 22 对它多了, 收掉 19 (负的上边距, 占位同样少)
private fun Modifier.trimTop(d: androidx.compose.ui.unit.Dp) = layout { m, c -> m.measure(c).let { p -> val t = d.roundToPx().coerceAtMost(p.height); layout(p.width, p.height - t) { p.place(0, -t) } } }
