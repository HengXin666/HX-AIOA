// HX-UI: 无对应件。聊天输入区: 左上方叠放的驻留 Agent, 回复条, 悬浮玻璃输入栏。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.zIndex
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private const val INPUT_SP = 16
private val DOCK_AVATAR = 30.dp
private val DOCK_OVERLAP = 9.dp
private val COMPOSER_H = 56.dp
private val DOCK_KEY = 44.dp
private val DOCK_R = 28.dp
private val CHIP_H = 28.dp
private val EXTRA_W = 64.dp
private const val END_SEND = 0
private const val END_STOP = 1
private const val END_MIC = 2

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
    val bg = if (Aioa.tokens.dark) Color(0xFF111114) else Color(0xFFEEF0F3)
    AnimatedVisibility(agents.isNotEmpty(), enter = fadeIn(tween(180)) + expandVertically(Springs.smooth()), exit = fadeOut(tween(125)) + shrinkVertically(Springs.smooth())) {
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
                transitionSpec = { (fadeIn(tween(150, 50)) + slideInHorizontally(Springs.snappy()) { -it / 6 }) togetherWith fadeOut(tween(100)) },
            ) { p ->
                if (p != null) Row(
                    Modifier.raisedSkin(RoundedCornerShape(percent = 50)).padding(start = 10.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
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
    AnimatedVisibility(target != null, enter = expandVertically(Springs.smooth()) + fadeIn(tween(180)), exit = shrinkVertically(Springs.smooth()) + fadeOut(tween(125))) {
        val t = target ?: return@AnimatedVisibility
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.width(2.dp).heightIn(min = 30.dp).clip(CircleShape).background(c.accent))
            Column(Modifier.weight(1f)) {
                Text("回复 ${t.who.name}", c.text, 12, weight = FontWeight.SemiBold)
                Text(t.text, c.textSecondary, 12)
            }
            Box(Modifier.size(28.dp).clip(CircleShape).pressable(onCancel), contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 16.dp) }
        }
    }
}

/** 点 + 展开的一排入口 (附件, 新建, 切换...): 输入栏上方一条玻璃托盘, 图标在上小字在下, 多了横滑。 */
@Composable
private fun ExtrasTray(open: Boolean, extras: List<ChatAction>, onClose: () -> Unit) {
    val c = Aioa.colors
    AnimatedVisibility(open && extras.isNotEmpty(), enter = expandVertically(Springs.smooth()) + fadeIn(tween(180)), exit = shrinkVertically(Springs.smooth()) + fadeOut(tween(125))) {
        Row(
            Modifier.fillMaxWidth().padding(bottom = 8.dp).overlaySkin(RoundedCornerShape(18.dp), 24.dp).horizontalScroll(rememberScrollState()).padding(6.dp),
        ) {
            extras.forEach { a ->
                val tone = if (a.danger) c.danger else c.text
                Column(
                    Modifier.width(EXTRA_W).clip(RoundedCornerShape(12.dp)).pressable { onClose(); a.run() }.padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(a.icon, tone, 20.dp)
                    Text(a.label, if (a.danger) c.danger else c.textSecondary, 11)
                }
            }
        }
    }
}

/**
 * 输入坞 (布局 v2 S08): 一整块悬浮玻璃, 最小 56 高圆角 28; 上面可选芯片行 (写给谁, 引用) 与一行说明, 下面左 + , 中间输入,
 * onMention 非空时有 @ 键, 右边有字时麦克风换成蓝色发送钮 (缩放淡入)。
 * 发送由调用方插入气泡并清空文字, 气泡入场见 [chatEntrance]。
 * running = 有回复在跑: 输入框空着时右边是停止钮 (有字仍是发送, 运行中也能插话); extras 非空时 + 号展开 [ExtrasTray]。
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
) {
    val c = Aioa.colors
    val pill = RoundedCornerShape(percent = 50)
    val send = if (Aioa.tokens.dark) Color(0xFF3F7DF7) else Color(0xFF1C78F2)
    Column(modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, top = 4.dp, bottom = 10.dp)) {
        Box(Modifier.padding(bottom = 8.dp)) { AgentDock(agents, dockSelected, onDockSelect) }
        ReplyBar(replyTo, onCancelReply)
        ExtrasTray(extrasOpen, extras) { onExtras(false) }
        // 坞外壳 (T4): 芯片行与说明在输入行上面, 同一块玻璃
        Column(Modifier.fillMaxWidth().heightIn(min = COMPOSER_H).overlaySkin(RoundedCornerShape(DOCK_R), DOCK_R).padding(horizontal = 6.dp, vertical = 6.dp)) {
            if (chips.isNotEmpty()) ChipRow(chips)
            if (chipNote.isNotEmpty()) Text(chipNote, c.textSecondary, 12, Modifier.padding(start = 10.dp, bottom = 4.dp))
            Row(Modifier.fillMaxWidth().heightIn(min = DOCK_KEY), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    Modifier.size(DOCK_KEY).clip(CircleShape).pressable { if (extras.isNotEmpty()) onExtras(!extrasOpen) },
                    contentAlignment = Alignment.Center,
                ) { Icon(if (extrasOpen && extras.isNotEmpty()) "x" else "plus", c.textSecondary, 20.dp) }
                Box(Modifier.weight(1f).padding(horizontal = 6.dp, vertical = 6.dp)) {
                    if (text.isEmpty()) Text(placeholder, c.textSecondary, INPUT_SP)
                    BasicTextField(
                        text, onText, Modifier.fillMaxWidth(), maxLines = 6,
                        textStyle = TextStyle(color = c.text, fontSize = INPUT_SP.sp, fontFamily = LocalFonts.current.text),
                        cursorBrush = SolidColor(send),
                    )
                }
                onMention?.let { m -> Box(Modifier.size(DOCK_KEY).clip(CircleShape).pressable(m), contentAlignment = Alignment.Center) { Icon("at-sign", c.textSecondary, 19.dp) } }
                val key = if (text.isNotBlank()) END_SEND else if (running) END_STOP else END_MIC
                AnimatedContent(
                    key,
                    transitionSpec = { (scaleIn(Springs.snappy(), .6f) + fadeIn(tween(120))) togetherWith (scaleOut(tween(85), .6f) + fadeOut(tween(85))) },
                ) { k ->
                    when (k) {
                        END_SEND -> Box(Modifier.size(DOCK_KEY).clip(pill).background(send).pressable(onSend), contentAlignment = Alignment.Center) {
                            Icon("arrow-up", Color.White, 18.dp)
                        }
                        // 停止用前景色实心圆 + 方块, 与蓝色发送钮一眼分开
                        END_STOP -> Box(Modifier.size(DOCK_KEY).clip(pill).background(c.text).pressable(onStop), contentAlignment = Alignment.Center) {
                            Box(Modifier.size(12.dp).clip(RoundedCornerShape(3.dp)).background(c.background))
                        }
                        else -> Box(Modifier.size(DOCK_KEY).clip(CircleShape).pressable {}, contentAlignment = Alignment.Center) { Icon("mic", c.textSecondary, 19.dp) }
                    }
                }
            }
        }
    }
}

/** 芯片行: 高 28, 圆角 6, 横向滚动 (不是手势)。 */
@Composable
private fun ChipRow(chips: List<ComposerChip>) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.tag)
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(start = 6.dp, end = 6.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        chips.forEach { ch ->
            Row(Modifier.heightIn(min = CHIP_H).raisedSkin(shape).padding(start = 8.dp, end = if (ch.onRemove != null) 2.dp else 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                ch.icon?.let { Icon(it, c.textSecondary, 14.dp) }
                Text(ch.label, c.text, 12, weight = FontWeight.Medium)
                ch.onRemove?.let { r -> Box(Modifier.size(CHIP_H).clip(CircleShape).pressable(r), contentAlignment = Alignment.Center) { Icon("x", c.textSecondary, 12.dp) } }
            }
        }
    }
}
