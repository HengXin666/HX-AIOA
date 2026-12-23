package com.hengxin.aioa.kit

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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

// 格子 (#942, 与 Web kit/cells.tsx 同名同义): 集数, 章节, 签到日通用, 不认哪种媒体;
// 一格一个短标签, on 主色填满, tone 右上角色点, dim 变淡, 点一格; 每格至少 44dp (同 Web 2.75rem), 按宽度排满
private val CELL_MIN = 44.dp
private val CELL_H = 40.dp
private val GAP = 6.dp
private val TONE_DOT = 6.dp
private const val LABEL_SP = 14
private const val NOTE_SP = 12
private const val DIM_ALPHA = 0.45f

/** 一格的数据: [note] 是读屏说明 (如 "第 3 集 · 看过")。 */
data class KitGridCell(val id: String, val label: String, val on: Boolean = false, val tone: KitTone = KitTone.Default, val dim: Boolean = false, val note: String? = null, val onOpen: (() -> Unit)? = null)

/** 一排几格: 每格至少 44dp, 间距 6dp (同 Web repeat(auto-fill, minmax(2.75rem, 1fr)))。 */
fun kitCellCols(widthDp: Float): Int = maxOf(1, ((widthDp + GAP.value) / (CELL_MIN.value + GAP.value)).toInt())

@Composable
private fun Cell(cell: KitGridCell, modifier: Modifier) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(AioaShape.control)
    Box(
        modifier.height(CELL_H).clip(shape).background(if (cell.on) c.accent else c.page).border(1.dp, if (cell.on) c.accent else c.border, shape)
            .then(if (cell.onOpen != null) Modifier.pressable(cell.onOpen) else Modifier).alpha(if (cell.dim) DIM_ALPHA else 1f)
            .semantics(mergeDescendants = true) { contentDescription = cell.note ?: cell.label },
        contentAlignment = Alignment.Center,
    ) {
        Text(cell.label, if (cell.on) c.onAccent else c.text, LABEL_SP, weight = FontWeight.Medium)
        if (cell.tone != KitTone.Default) Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(TONE_DOT).clip(CircleShape).background(cell.tone.color(c.textSecondary)))
    }
}

/** 格子网格: 可带一行标题与一行说明 (图例); 没有格子时画 [empty] 一句空态。 */
@Composable
fun KitCellGrid(items: List<KitGridCell>, modifier: Modifier = Modifier, title: String? = null, note: String? = null, empty: String? = null) {
    val c = Aioa.colors
    if (items.isEmpty()) {
        KitQuiet(empty ?: "暂时没有", modifier)
        return
    }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null || note != null) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                title?.let { Text(it, c.text, LABEL_SP, weight = FontWeight.Medium) }
                note?.let { Text(it, c.textSecondary, NOTE_SP) }
            }
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val cols = kitCellCols(maxWidth.value)
            Column(verticalArrangement = Arrangement.spacedBy(GAP)) {
                items.chunked(cols).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(GAP)) {
                        for (k in 0 until cols) Box(Modifier.weight(1f)) { row.getOrNull(k)?.let { Cell(it, Modifier.fillMaxWidth()) } }
                    }
                }
            }
        }
    }
}
