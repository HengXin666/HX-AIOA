package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 插件界面 1.5 (#942) 的格子节点, 与 Web pview/ViewGrid.tsx + kit/cells.tsx 同规则: 点一格执行 action, 写了 confirm 先确认;
// 四态 (#2204, 学 Animeko): on 浅主色底 + 左上 ✓ (看过), next 主色描边 (下一话), 普通格 (已播没看), dim 虚线变淡 (未播);
// count 右下角小字 (讨论数); 有 menu 时长按一格弹出菜单, 执行时 args 带上 cell: 那一格的 id; 点下到回包前那一格显示动作的 pending 文案
private val CELL_H = 44.dp
private val GAP = 6.dp
private val TONE_DOT = 6.dp
private val NEXT_W = 2.dp
private val DASH = floatArrayOf(6f, 4f)
private const val LABEL_SP = 14
private const val NOTE_SP = 12
private const val MINI_SP = 9
private const val DIM_ALPHA = 0.45f
private const val ON_FILL = 0.15f
private const val ON_LINE = 0.5f

@Composable
private fun PvCell(g: PvGridCell, modifier: Modifier, onOpen: (() -> Unit)?, onMenu: (() -> Unit)?) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.control)
    val line = when {
        g.on -> Modifier.border(1.dp, c.accent.copy(alpha = ON_LINE), shape)
        g.next -> Modifier.border(NEXT_W, c.accent, shape)
        g.dim -> Modifier.drawBehind {
            val r = AioaShape.control.toPx()
            drawRoundRect(c.border, cornerRadius = CornerRadius(r, r), style = Stroke(1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(DASH)))
        }
        else -> Modifier.border(1.dp, c.border, shape)
    }
    Box(
        modifier.height(CELL_H).clip(shape).background(if (g.on) c.accent.copy(alpha = ON_FILL) else c.page).then(line)
            .then(if (onOpen != null || onMenu != null) Modifier.pressable(onClick = onOpen, onLongClick = onMenu) else Modifier).alpha(if (g.dim) DIM_ALPHA else 1f)
            .semantics(mergeDescendants = true) { contentDescription = g.note ?: g.label },
        contentAlignment = Alignment.Center,
    ) {
        Text(g.label, c.text, LABEL_SP, weight = FontWeight.Medium)
        if (g.on) Text("✓", c.accent, MINI_SP, Modifier.align(Alignment.TopStart).padding(start = 4.dp, top = 2.dp))
        kitTone(g.tone).takeIf { it != KitTone.Default }?.let { Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(TONE_DOT).clip(CircleShape).background(it.color(c.textSecondary))) }
        g.count?.let { Text(it, c.textSecondary, MINI_SP, Modifier.align(Alignment.BottomEnd).padding(end = 4.dp, bottom = 2.dp)) }
    }
}

@Composable
internal fun PvGrid(n: PvNode.Grid) {
    val host = LocalPvHost.current
    val c = Aioa.colors
    var ask by remember { mutableStateOf<PvAction?>(null) }
    var menuAt by remember { mutableStateOf<String?>(null) }
    var busyAt by remember { mutableStateOf<String?>(null) }
    val run = { a: PvAction -> if (a.confirm != null) ask = a else host.act(a, null) {} }
    val runCell = { id: String, a: PvAction ->
        if (a.confirm != null) ask = a
        else {
            busyAt = id
            host.act(a, null) { if (busyAt == id) busyAt = null }
        }
    }
    if (n.items.isEmpty()) return KitQuiet(n.empty ?: "暂时没有")
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (n.title != null || n.note != null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                n.title?.let { Text(it, c.text, LABEL_SP, weight = FontWeight.Medium) }
                n.note?.let { Text(it, c.textSecondary, NOTE_SP) }
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val cols = kitCellCols(maxWidth.value)
            Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
                n.items.chunked(cols).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                        for (k in 0 until cols) Box(Modifier.weight(1f)) {
                            val g = row.getOrNull(k) ?: return@Box
                            val a = g.action
                            val menu = n.menu.takeIf { it.isNotEmpty() && a != null }
                            val shown = if (busyAt == g.id) a?.pending?.let { g.copy(label = it) } ?: g else g
                            PvCell(shown, Modifier.fillMaxWidth(), a?.let { { runCell(g.id, it) } }, menu?.let { { menuAt = g.id } })
                            if (menu != null) KitMenu(menuAt == g.id, { menuAt = null }, menu.map { m -> KitMenuItem(m.label, danger = m.tone == "danger", onClick = { run(m.copy(args = m.args + ("cell" to g.id))) }) })
                        }
                    }
                }
            }
        }
    }
    ask?.let { PvAsk(it, host) { ask = null } }
}
