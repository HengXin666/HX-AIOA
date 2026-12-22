package com.hengxin.aioa.ui.chat

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.LocalReduceMotion
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.SheetLabel
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.proto.Reaction
import com.hengxin.aioa.proto.Reactions

// 表情反应 (#999, 对标 Telegram, 同 Web chat/Reactions.tsx): 只依赖 kit 与 proto, App 与截图测试画同一份
const val POINT_REACTIONS = "ui.chat.message.reactions"
const val POINT_REACT_PICK = "ui.chat.message.react.pick"
private val PILL = RoundedCornerShape(percent = 50)
private val PICK_CELL = 38.dp
private val WHO_MAX = 420.dp
private const val EMOJI_SP = 14
private const val COUNT_SP = 12
private const val PICK_SP = 22
private const val POP_FROM = 0.4f
private const val BUMP = 1.18f

/** 气泡下一行: 每种表情一颗 "👍 3", 我贴过的高亮; 点了贴上或取消, 长按看谁贴了; 新出现的弹出, 人数变了跳一下。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ReactionRow(list: List<Reaction>, me: String?, onToggle: (String) -> Unit, onWho: (String) -> Unit, modifier: Modifier = Modifier) {
    if (list.isEmpty()) return
    Point(POINT_REACTIONS) {
        FlowRow(modifier.padding(top = 3.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            list.forEach { r -> ReactPill(r, r.mine(me), { onToggle(r.emoji) }, { onWho(r.emoji) }) }
            Text(Reactions.WHO_TITLE, Aioa.colors.textSecondary, COUNT_SP - 1, Modifier.pointerTap { onWho(list.first().emoji) }.padding(horizontal = 4.dp))
        }
    }
}

@Composable
private fun ReactPill(r: Reaction, on: Boolean, onTap: () -> Unit, onHold: () -> Unit) {
    val c = Aioa.colors
    val still = LocalReduceMotion.current
    val k = remember(r.emoji) { Animatable(if (still) 1f else POP_FROM) }
    LaunchedEffect(r.emoji, r.count) {
        if (still) return@LaunchedEffect
        if (k.value >= 1f) k.snapTo(BUMP)
        k.animateTo(1f, spring(dampingRatio = Spring.DampingRatioMediumBouncy, stiffness = Spring.StiffnessMediumLow))
    }
    Row(
        Modifier.graphicsLayer { scaleX = k.value; scaleY = k.value }.clip(PILL)
            .background(if (on) c.secondaryContainer else c.surfaceHigh)
            .border(1.dp, if (on) c.accent else c.border, PILL)
            .pressable(onClick = onTap, onLongClick = onHold).padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(r.emoji, c.text, EMOJI_SP)
        Text(r.count.toString(), if (on) c.accent else c.textSecondary, COUNT_SP, weight = if (on) FontWeight.SemiBold else FontWeight.Medium)
    }
}

/** 长按菜单顶上的快捷表情一排; 我贴过的垫底色, 再点就是取消。 */
@Composable
fun ReactPickRow(list: List<Reaction>, me: String?, onPick: (String) -> Unit) = Point(POINT_REACT_PICK) {
    val c = Aioa.colors
    Row(Modifier.padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        Reactions.QUICK.forEach { e ->
            val on = list.any { it.emoji == e && it.mine(me) }
            Box(
                Modifier.size(PICK_CELL).clip(CircleShape).background(if (on) c.secondaryContainer else Color.Transparent).pressable { onPick(e) },
                contentAlignment = Alignment.Center,
            ) { Text(e, c.text, PICK_SP) }
        }
    }
}

/** 谁贴了: 按表情分段列名字, 点开的那种排最前; 我自己写 "你"。 */
@Composable
fun ReactWhoBody(list: List<Reaction>, me: String?, focus: String?) {
    val c = Aioa.colors
    val order = list.sortedByDescending { it.emoji == focus }
    Column(Modifier.padding(16.dp).heightIn(max = WHO_MAX).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetLabel(Reactions.WHO_TITLE)
        if (order.isEmpty()) Text("还没人贴", c.textSecondary, COUNT_SP + 1)
        order.forEach { r ->
            Text("${r.emoji}  ${r.count} 人", c.text, EMOJI_SP, weight = FontWeight.SemiBold)
            KitRowGroup { r.users.forEach { u -> KitRow(if (u.id == me) Reactions.YOU else u.name, selected = u.id == me) } }
        }
    }
}

@Composable
fun ReactWhoSheet(list: List<Reaction>, me: String?, focus: String?, close: () -> Unit) = Sheet(close) { ReactWhoBody(list, me, focus) }
