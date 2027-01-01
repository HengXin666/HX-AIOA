// HX-UI: 无对应件。聊天输入区: 左上方叠放的驻留 Agent, 回复条, 琉璃浮动输入卡 (layout.css 107-145, 1308-1344) 与从 + 向上弹出的 "更多" 菜单 (layout.css 1429-1560)。
package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.animation.AnimatedContent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex

// 编辑器 14 / 400 (typography.css)
private const val INPUT_SP = 14
private val DOCK_AVATAR = 30.dp
private val DOCK_OVERLAP = 9.dp
private val CHIP_H = 28.dp
// 输入卡: 左右 10, 底 8 (手机上离屏幕底留一道卡缝), 圆角 14, 单行 44, 无内框; 圆钮 28 (底 10%, 打开 26%), 发送 30 (主色 0.92, 距右 8 底 7)
private val CARD_MARGIN = 10.dp
private val CARD_BOTTOM = 8.dp
private val FIELD_MIN = 44.dp
private val ROUND_KEY = 28.dp
private val SEND_KEY = 30.dp
private const val KEY_ALPHA = 0.10f
private const val OPEN_ALPHA = 0.26f
private const val SEND_ALPHA = 0.92f
private const val TURN_MS = 170
// motion.css §3: 发送钮按下 scale(0.86) rotate(-12deg)
private const val SEND_SCALE = 0.86f
private const val SEND_TURN = -12f
// motion.css 174-187 聚焦: 1px brand 0.28 外圈 + 18px brand (0.15 x 0.9 + 0.08) 光晕 + --ll-shadow, 220ms
private const val RING_ALPHA = 0.28f
private val FOCUS_GLOW = 18.dp
private const val FOCUS_GLOW_ALPHA = 0.215f
// "更多" 菜单 (layout.css 1440-1560): 贴 + 向上弹出, 距卡 8, 左 2, 宽 176-260, 内边距 6, 行距 2; 行高 34 按手机放到 48, 圆角 10, 按下 brand 12%, 图标 18 次要色, 字 13
private val MENU_GAP = 8.dp
private val MENU_LEFT = 2.dp
private val MENU_MIN_W = 176.dp
private val MENU_MAX_W = 260.dp
private val MENU_PAD = 6.dp
private val MENU_ROW_GAP = 2.dp
private val MENU_ROW_R = 10.dp
private val MENU_ICON = 18.dp
private const val MENU_SP = 13
private const val MENU_PRESS_ALPHA = 0.12f


/** 坞里的芯片 (布局 v2 S08): 写给谁, 引用几条, 附件; onRemove 非空时带 ✕。 */
@Immutable
data class ComposerChip(val id: String, val label: String, val icon: String? = null, val onRemove: (() -> Unit)? = null)

/** 一个驻留 / 后台的 Agent: running = 正在干活 (头像外转荧光弧), 否则静止待命。 */
@Immutable
data class DockedAgent(val who: Who, val running: Boolean, val doing: String = "")

/**
 * 驻留 Agent: 输入栏左上方一摞叠放的头像 (30dp, 互相压 9dp), 在跑的排前面, 带光环并四处看;
 * 摞旁边一粒胶囊写 "谁在做什么" (默认第一个在跑的, 点某个头像换成它)。
 */
@Composable
fun AgentDock(agents: List<DockedAgent>, selected: String?, onSelect: (String?) -> Unit) {
    val c = Aioa.colors
    val sorted = agents.sortedByDescending { it.running }
    val bg = c.background
    AnimatedVisibility(agents.isNotEmpty(), enter = kitRevealIn(), exit = kitRevealOut()) {
        Row(Modifier.padding(start = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            sorted.forEachIndexed { i, a ->
                // 先画的在上层: 摞的左边是最要紧的那个
                Box(
                    Modifier.zIndex((sorted.size - i).toFloat()).offset(x = -DOCK_OVERLAP * i)
                        .size(DOCK_AVATAR + 4.dp).clip(CircleShape).background(bg),
                    contentAlignment = Alignment.Center,
                ) { OrbitAvatar(a.who, DOCK_AVATAR, a.running, onClick = { onSelect(if (selected == a.who.id) null else a.who.id) }) }
            }
            val pick = sorted.firstOrNull { it.who.id == selected } ?: sorted.firstOrNull { it.running }
            val running = sorted.count { it.running }
            AnimatedContent(
                pick,
                Modifier.offset(x = -DOCK_OVERLAP * (sorted.size - 1) + 8.dp),
                transitionSpec = { (fadeIn(tween(HxMotion.CROSS_IN_MS, HxMotion.CROSS_DELAY_MS, HxMotion.easeOut)) + slideInHorizontally(HxMotion.snappy()) { -it / 6 }) togetherWith fadeOut(tween(HxMotion.CROSS_OUT_MS, easing = HxMotion.easeOut)) },
            ) { p ->
                if (p != null) Row(
                    Modifier.liuli(RoundedCornerShape(percent = 50), LiuliWeight.Pill).padding(start = 10.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(Modifier.size(6.dp).clip(CircleShape).background(if (p.running) p.who.tint else c.textSecondary))
                    Text(p.who.name, c.text, 12, weight = FontWeight.Medium)
                    Text(p.doing.ifEmpty { if (p.running) "在跑" else "待命" }, c.textSecondary, 12)
                    if (running > 1 && selected == null) Text("+${running - 1}", c.textSecondary, 11)
                }
            }
        }
    }
}

/** 回复条: 输入框上方, "回复 某人" + 原文一行 + 关闭; 进出是展开收起。 */
@Composable
private fun ReplyBar(target: ChatMsg?, onCancel: () -> Unit) {
    val c = Aioa.colors
    AnimatedVisibility(target != null, enter = kitRevealIn(), exit = kitRevealOut()) {
        val t = target ?: return@AnimatedVisibility
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.width(2.dp).heightIn(min = 30.dp).clip(CircleShape).background(if (LocalStillRoom.current) c.textSecondary else c.accent))
            Column(Modifier.weight(1f)) {
                Text("回复 ${t.who.name}", c.text, 12, weight = FontWeight.SemiBold)
                Text(t.text, c.textSecondary, 12)
            }
            Box(Modifier.size(28.dp).clip(CircleShape).pressable(onCancel), contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 16.dp) }
        }
    }
}

/**
 * 点 + 弹出的 "更多" 菜单 (layout.css 1440-1560): 贴着 + 向上弹出的竖排菜单, 一行图标 + 文字; 浮层材质 + card-shadow, 圆角 14;
 * 进场 pop-in (220ms, 原点左下, motion.css 117-143), 各行 tool-in 错落 20ms。不占布局, 画在输入卡上方。
 */
@Composable
private fun MoreMenu(open: Boolean, extras: List<ChatAction>, onClose: () -> Unit, modifier: Modifier = Modifier) {
    val drop = with(LocalDensity.current) { LiuliMotion.POP_DROP.roundToPx() }
    val origin = TransformOrigin(0f, 1f)
    AnimatedVisibility(
        open && extras.isNotEmpty(),
        modifier.above(MENU_GAP, MENU_LEFT),
        enter = fadeIn(liuliSpec(tween(LiuliMotion.POP_MS, easing = LiuliMotion.ease))) +
            scaleIn(liuliSpec(tween(LiuliMotion.POP_MS, easing = LiuliMotion.ease)), LiuliMotion.POP_SCALE, origin) +
            slideInVertically(liuliSpec(tween(LiuliMotion.POP_MS, easing = LiuliMotion.ease))) { drop },
        exit = fadeOut(liuliSpec(tween(LiuliMotion.POP_OUT_MS, easing = LiuliMotion.cssEaseIn))) +
            scaleOut(liuliSpec(tween(LiuliMotion.POP_OUT_MS, easing = LiuliMotion.cssEaseIn)), LiuliMotion.POP_OUT_SCALE, origin),
    ) {
        val shape = RoundedCornerShape(Liuli.radius)
        Column(
            Modifier.width(IntrinsicSize.Max).widthIn(MENU_MIN_W, MENU_MAX_W).liuliShadow(shape).liuli(shape).padding(MENU_PAD),
            verticalArrangement = Arrangement.spacedBy(MENU_ROW_GAP),
        ) {
            extras.forEachIndexed { i, a -> MoreRow(a, Modifier.liuliToolIn(i)) { onClose(); a.run() } }
        }
    }
}

@Composable
private fun MoreRow(a: ChatAction, modifier: Modifier, onClick: () -> Unit) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val bg = liuliStateTint(pressed, MENU_PRESS_ALPHA, LiuliMotion.FAST_MS)
    val icon = if (a.danger) c.danger else if (pressed) c.accent else c.textSecondary
    val label = if (a.danger) c.danger else if (pressed) c.accent else c.text
    Row(
        modifier.fillMaxWidth().height(AioaSize.touch).clip(RoundedCornerShape(MENU_ROW_R)).background(bg).pressState({ pressed = it }, onClick).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(a.icon, icon, MENU_ICON)
        Text(a.label, label, MENU_SP)
    }
}

/** 把内容画在锚点上方 gap 处 (左移 x), 自己不占位置: "更多" 菜单盖在线程上, 不把输入卡顶起来。 */
private fun Modifier.above(gap: Dp, x: Dp): Modifier = layout { m, cons ->
    val p = m.measure(cons.copy(minWidth = 0, minHeight = 0, maxHeight = Constraints.Infinity))
    layout(0, 0) { p.place(x.roundToPx(), -p.height - gap.roundToPx()) }
}

/** 输入卡的投影 (motion.css 174-187): 平时 card-shadow (微光 + --ll-shadow); 聚焦时 1px 主色外圈 + 18px 主色光晕 + --ll-shadow, 220ms 渐变。 */
@Composable
private fun Modifier.cardGlow(shape: Shape, focused: Boolean): Modifier {
    val brand = Aioa.colors.accent
    val k by animateFloatAsState(if (focused) 1f else 0f, liuliSpec(tween(LiuliMotion.DUR_MS, easing = LiuliMotion.ease)), label = "focus")
    val glow = Shadow(lerp(Liuli.GLOW_RADIUS, FOCUS_GLOW, k), brand.copy(alpha = Liuli.GLOW_ALPHA + (FOCUS_GLOW_ALPHA - Liuli.GLOW_ALPHA) * k))
    return dropShadow(shape, glow).dropShadow(shape, Shadow(0.dp, brand.copy(alpha = RING_ALPHA * k), spread = 1.dp)).dropShadow(shape, Liuli.shadow)
}

/**
 * 输入区, 琉璃浮动输入卡 (layout.css 107-145, 1308-1344, motion.css §3 §4): 一张卡, 左右 10, 圆角 14, 单行 44, 材质 acrylic x 0.5 + blur 40, 卡本身就是框, 里面不再套框;
 * 卡左边 + 与 @ 两颗 28 的圆钮 (onMention 为 null 时没有 @, 单聊), 右边 30 的主色发送钮 (纸飞机), 按下缩小并转 -12 度; 聚焦时卡外亮一圈主色光。
 * running = 有回复在跑: 输入框空着时发送钮换成停止钮 (有字仍是发送, 运行中也能插话);
 * extras 非空时 + 号转 45 度并向上弹出 [MoreMenu]。发送由调用方插入气泡并清空文字, 气泡入场见 [liuliMsgEnter]。
 */
@Composable
fun ChatComposer(
    text: String,
    onText: (String) -> Unit,
    onSend: () -> Unit,
    modifier: Modifier = Modifier,
    replyTo: ChatMsg? = null,
    onCancelReply: () -> Unit = {},
    agents: List<DockedAgent> = emptyList(),
    dockSelected: String? = null,
    onDockSelect: (String?) -> Unit = {},
    placeholder: String = "发消息",
    running: Boolean = false,
    onStop: () -> Unit = {},
    extras: List<ChatAction> = emptyList(),
    extrasOpen: Boolean = false,
    onExtras: (Boolean) -> Unit = {},
    chips: List<ComposerChip> = emptyList(),
    chipNote: String = "",
    onMention: (() -> Unit)? = null,
    marks: List<String> = emptyList(),
) {
    val c = Aioa.colors
    val still = LocalStillRoom.current
    // 静排法 (#2567): 朱色只给发送键, @ 实体垫灰
    val markFill = if (still) messageInk().fill else c.accent.copy(alpha = MARK_ALPHA)
    val marked = remember(marks, markFill) { if (marks.isEmpty()) VisualTransformation.None else MarkTransformation(marks, markFill) }
    val card = RoundedCornerShape(Liuli.radius)
    var focused by remember { mutableStateOf(false) }
    // 文字连同光标 (#689): 外面改了文字 (选 @, 引用, 长按头像) 时光标放到改动段末尾, 不沿用旧位置 (原来停在 @ 前面)
    var field by remember { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    if (field.text != text) field = TextFieldValue(text, TextRange(caretAfterEdit(field.text, text)))
    val open = extrasOpen && extras.isNotEmpty()
    val side = if (still) PILL_SIDE else CARD_MARGIN
    Column(modifier.fillMaxWidth().padding(start = side, end = side, bottom = if (still) PILL_BOTTOM else CARD_BOTTOM)) {
        Box(Modifier.padding(bottom = 8.dp)) { AgentDock(agents, dockSelected, onDockSelect) }
        ReplyBar(replyTo, onCancelReply)
        Box(Modifier.fillMaxWidth()) {
            if (still) StillComposerCard(
                field, { v -> field = v; if (v.text != text) onText(v.text) }, placeholder, onSend, running, onStop,
                open, { if (extras.isNotEmpty()) onExtras(!extrasOpen) }, onMention,
                chips = {
                    if (chips.isNotEmpty()) ChipRow(chips)
                    if (chipNote.isNotEmpty()) Text(chipNote, c.textSecondary, 12, Modifier.padding(start = 16.dp, top = 6.dp))
                },
                marked = marked,
            ) else Column(Modifier.fillMaxWidth().cardGlow(card, focused).liuli(card, LiuliWeight.Heavy)) {
                if (chips.isNotEmpty()) ChipRow(chips)
                if (chipNote.isNotEmpty()) Text(chipNote, c.textSecondary, 12, Modifier.padding(start = 16.dp, top = 6.dp))
                Row(Modifier.fillMaxWidth().heightIn(min = FIELD_MIN).padding(start = 8.dp, end = 7.dp), verticalAlignment = Alignment.Bottom) {
                    Row(Modifier.padding(vertical = (FIELD_MIN - ROUND_KEY) / 2), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        RoundKey("plus", "更多", open, turn = true) { if (extras.isNotEmpty()) onExtras(!extrasOpen) }
                        onMention?.let { m -> RoundKey("at-sign", "提及", false, turn = false, action = m) }
                    }
                    Box(Modifier.weight(1f).padding(start = 10.dp, end = 8.dp, top = 12.dp, bottom = 12.dp)) {
                        if (text.isEmpty()) Text(placeholder, c.textSecondary, INPUT_SP)
                        BasicTextField(
                            field, { v -> field = v; if (v.text != text) onText(v.text) }, Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }, maxLines = 6,
                            textStyle = TextStyle(color = c.text, fontSize = INPUT_SP.sp, fontFamily = LocalFonts.current.text),
                            cursorBrush = SolidColor(c.accent),
                            visualTransformation = marked,
                        )
                    }
                    val stop = text.isBlank() && running
                    AnimatedContent(
                        stop,
                        Modifier.padding(vertical = (FIELD_MIN - SEND_KEY) / 2),
                        transitionSpec = { (scaleIn(HxMotion.snappy(), HxMotion.BADGE_SCALE) + fadeIn(HxMotion.fadeInFast())) togetherWith (scaleOut(HxMotion.fadeOutFast(), HxMotion.BADGE_SCALE) + fadeOut(HxMotion.fadeOutFast())) },
                    ) { s ->
                        // 停止是凸起灰钮 + 文字色方块, 与主色发送钮一眼分开
                        if (s) Box(Modifier.size(SEND_KEY).semantics { role = Role.Button; contentDescription = "停止"; onClick { onStop(); true } }.liuliPress(onStop).raisedSkin(CircleShape), contentAlignment = Alignment.Center) {
                            Box(Modifier.size(10.dp).clip(RoundedCornerShape(2.dp)).background(c.text))
                        } else SendKey(onSend)
                    }
                }
            }
            MoreMenu(open, extras, { onExtras(false) })
        }
    }
}

/** 输入框左边的圆钮 (input-bar.css §4): 28, 玻璃字 10% 底 + 次要色 16 图标; 打开时主色 26% 底 + 主色图标, + 转 45 度 (170ms)。按压回弹同 motion.css §3。 */
@Composable
private fun RoundKey(icon: String, label: String, open: Boolean, turn: Boolean, action: () -> Unit) {
    val c = Aioa.colors
    val spec = liuliSpec(tween<Color>(LiuliMotion.FAST_MS, easing = LiuliMotion.cssEase))
    val bg by animateColorAsState(if (open) c.accent.copy(alpha = OPEN_ALPHA) else c.text.copy(alpha = KEY_ALPHA), spec, label = "key")
    val ink by animateColorAsState(if (open) c.accent else c.textSecondary, spec, label = "ink")
    val deg by animateFloatAsState(if (open && turn) 45f else 0f, liuliSpec(tween(TURN_MS, easing = LiuliMotion.cssEase)), label = "turn")
    Box(Modifier.size(ROUND_KEY).semantics { role = Role.Button; contentDescription = label; onClick { action(); true } }.liuliPress(action).clip(CircleShape).background(bg), contentAlignment = Alignment.Center) {
        Icon(icon, ink, 16.dp, Modifier.graphicsLayer { rotationZ = deg })
    }
}

/** 发送钮 (input-bar.css §5, motion.css §3): 30 主色 92% 圆 + 纸飞机; 按下 80ms 缩到 0.86 并转 -12 度, 松开 180ms 回弹。 */
@Composable
private fun SendKey(onSend: () -> Unit) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val spec = if (pressed) tween<Float>(LiuliMotion.PRESS_IN_MS, easing = LiuliMotion.cssEase) else tween(LiuliMotion.PRESS_OUT_MS, easing = LiuliMotion.spring)
    val k by animateFloatAsState(if (pressed) 1f else 0f, liuliSpec(spec), label = "send")
    Box(
        Modifier.size(SEND_KEY)
            .semantics { role = Role.Button; contentDescription = "发送"; onClick { onSend(); true } }
            .graphicsLayer { val s = 1f - (1f - SEND_SCALE) * k; scaleX = s; scaleY = s; rotationZ = SEND_TURN * k }
            .clip(CircleShape).background(c.accent.copy(alpha = SEND_ALPHA))
            .pointerInput(onSend) { detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { onSend() }) },
        contentAlignment = Alignment.Center,
    ) { Icon("send", c.onAccent, 16.dp) }
}

/** 芯片行: 高 28, 圆角 6, 横向滚动 (不是手势)。 */
@Composable
private fun ChipRow(chips: List<ComposerChip>) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.tag)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 8.dp, end = 8.dp, top = 8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        chips.forEach { ch ->
            Row(Modifier.heightIn(min = CHIP_H).raisedSkin(shape).padding(start = 8.dp, end = if (ch.onRemove != null) 2.dp else 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                ch.icon?.let { Icon(it, c.textSecondary, 14.dp) }
                Text(ch.label, c.text, 12, weight = FontWeight.Medium)
                ch.onRemove?.let { r -> Box(Modifier.size(CHIP_H).clip(CircleShape).pressable(r), contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 12.dp) } }
            }
        }
    }
}

private const val MARK_ALPHA = 0.18f

/** 文字里每个 "@名字" 实体的位置 (#661, 同 Web quote-mention.ts tagRanges): 后面是空白或结尾才算, 长的先占。 */
fun mentionRanges(text: String, tags: List<String>): List<IntRange> {
    val out = mutableListOf<IntRange>()
    for (tag in tags.filter { it.length > 1 }.distinct().sortedByDescending { it.length }) {
        var i = text.indexOf(tag)
        while (i >= 0) {
            val end = i + tag.length
            if ((end == text.length || text[end].isWhitespace()) && out.none { i < it.last + 1 && end > it.first }) out += i until end
            i = text.indexOf(tag, i + 1)
        }
    }
    return out.sortedBy { it.first }
}

/** 切点 ui.chat.composer.mention (#661): 输入框里的 @ 实体垫一层底色, 字位不变 (偏移一一对应)。 */
private class MarkTransformation(private val tags: List<String>, private val fill: Color) : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val ranges = mentionRanges(text.text, tags)
        if (ranges.isEmpty()) return TransformedText(text, OffsetMapping.Identity)
        val b = AnnotatedString.Builder(text)
        for (r in ranges) b.addStyle(SpanStyle(background = fill), r.first, r.last + 1)
        return TransformedText(b.toAnnotatedString(), OffsetMapping.Identity)
    }
}
