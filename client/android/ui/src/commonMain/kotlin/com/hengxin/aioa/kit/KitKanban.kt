package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 看板 (#1308, 与 Web kit/kanban.tsx 同名同义): 一列一种状态横向排开, 列宽占可用宽大半 (露出下一列的边提示还能滑), 宽屏并排;
// 列头圆点 + 标题 + 计数; 卡片一行标题 + 次行, 可带勾选圈 (颜色是优先级) 与右上角小标签; 点圈勾选, 点卡打开, 长按出 "移到 <列>" 菜单
private const val COL_RATIO = 0.86f
private const val COL_MAX = 320
private const val COL_GAP = 10
private const val RING = 18
private const val TITLE_SP = 14
private const val META_SP = 12
private const val HEAD_SP = 14
private val COL_SHAPE = RoundedCornerShape(12.dp)
private val CARD_SHAPE = RoundedCornerShape(10.dp)

data class KitKanbanCard(val id: String, val title: String, val meta: String? = null, val tone: KitTone = KitTone.Default, val ring: KitTone = KitTone.Default, val done: Boolean = false, val badge: String? = null, val badgeTone: KitTone = KitTone.Muted)
data class KitKanbanColumn(val id: String, val title: String, val cards: List<KitKanbanCard>, val count: String? = null, val tone: KitTone = KitTone.Muted, val empty: String? = null)

@Composable
private fun KanbanCard(c: KitKanbanCard, cols: List<KitKanbanColumn>, from: String, onCheck: ((String) -> Unit)?, onOpen: ((String) -> Unit)?, onMove: ((String, String) -> Unit)?) {
    val k = Aioa.colors
    KitMenuBox({ cols.filter { it.id != from }.map { x -> KitMenuItem("移到 ${x.title}", icon = "arrow-right", onClick = { onMove?.invoke(c.id, x.id) }) } }) { openMenu ->
        Row(
            Modifier.fillMaxWidth().clip(CARD_SHAPE).background(k.surface).border(1.dp, k.border, CARD_SHAPE)
                .pointerInput(c.id, onOpen, onMove) { detectTapGestures(onTap = { onOpen?.invoke(c.id) }, onLongPress = onMove?.let { { _ -> openMenu() } }) }
                .padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            if (onCheck != null) {
                val col = if (c.done) KitTone.Success.color(k.accent) else (if (c.ring == KitTone.Default) KitTone.Muted else c.ring).color(k.textSecondary)
                Box(
                    Modifier.padding(top = 1.dp).size(RING.dp).clip(CircleShape).background(if (c.done) col else k.surface).border(2.dp, col, CircleShape)
                        .pointerInput(c.id, c.done) { detectTapGestures { if (!c.done) onCheck(c.id) } },
                    contentAlignment = Alignment.Center,
                ) { if (c.done) Text("✓", k.surface, META_SP, weight = FontWeight.Bold) }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(c.title, if (c.done) k.textSecondary else k.text, TITLE_SP, maxLines = 2)
                c.meta?.let { Text(it, if (c.tone == KitTone.Default) k.textSecondary else c.tone.color(k.textSecondary), META_SP) }
            }
            c.badge?.let { Text(it, c.badgeTone.color(k.textSecondary), META_SP, weight = FontWeight.Medium) }
        }
    }
}

@Composable
fun KitKanban(
    columns: List<KitKanbanColumn>,
    modifier: Modifier = Modifier,
    title: String? = null,
    empty: String? = null,
    onCheck: ((String) -> Unit)? = null,
    onOpen: ((String) -> Unit)? = null,
    onMove: ((String, String) -> Unit)? = null,
) {
    val k = Aioa.colors
    if (columns.isEmpty()) {
        KitQuiet(empty ?: "还没有列", modifier)
        return
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        title?.let { Text(it, k.text, HEAD_SP, weight = FontWeight.Medium) }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val fit = (maxWidth - (COL_GAP * (columns.size - 1)).dp) / columns.size
            val w = if (fit >= COL_MAX.dp * 0.75f) fit else minOf(maxWidth * COL_RATIO, COL_MAX.dp)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(COL_GAP.dp), verticalAlignment = Alignment.Top) {
                columns.forEach { col ->
                    Column(Modifier.width(w).clip(COL_SHAPE).background(k.surfaceAlt).padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(col.tone.color(k.textSecondary)))
                            Text(col.title, k.text, HEAD_SP, Modifier.weight(1f), FontWeight.Medium)
                            Text(col.count ?: col.cards.size.toString(), k.textSecondary, META_SP)
                        }
                        if (col.cards.isEmpty()) Text(col.empty ?: "没有卡片", k.textSecondary, META_SP, Modifier.fillMaxWidth().padding(vertical = 12.dp, horizontal = 4.dp))
                        col.cards.forEach { c -> KanbanCard(c, columns, col.id, onCheck, onOpen, onMove) }
                    }
                }
            }
        }
    }
}
