package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private const val DIM_ALPHA = 0.55f
private val ROW_MIN_CELL = 300.dp
private val INDENT = 12.dp
private val ROW_SHAPE = RoundedCornerShape(10.dp)
private val SPARK_OPEN = 64.dp

/** 列表: 宽屏按可用宽度排成多列; 有详情或链接的行点开看。 */
@Composable
internal fun PvRows(rows: List<PvRow>, empty: String?) {
    if (rows.isEmpty()) return Text(empty ?: "暂无", Aioa.colors.textSecondary, 13, Modifier.padding(vertical = 8.dp))
    AdaptiveGrid(rows, minCell = ROW_MIN_CELL) { PvRowView(it) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PvRowView(r: PvRow) {
    val c = Aioa.colors
    var open by rememberSaveable(r.id) { mutableStateOf(false) }
    val hasSpark = r.spark.size > 1
    val canOpen = r.detail.isNotEmpty() || r.links.isNotEmpty() || hasSpark
    // 描边不填底: 深色主题里 background 是纯黑, 填底会在卡片里成一块黑; 能点开的行走势只在点开后画大图
    Column(Modifier.fillMaxWidth().clip(ROW_SHAPE).border(1.dp, c.border, ROW_SHAPE).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Column(Modifier.fillMaxWidth().pressable(if (canOpen) ({ open = !open }) else null).alpha(if (r.dim) DIM_ALPHA else 1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(r.title, c.text, 15, Modifier.widthIn(max = 260.dp), FontWeight.SemiBold)
                r.badges.forEach { SoftTag(it.text, toneColor(it.tone, c.textSecondary)) }
            }
            r.subtitle?.let { Text(it, c.textSecondary, 12) }
            Row(verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) {
                    Text(r.value ?: "--", toneColor(r.tone), 22, weight = FontWeight.SemiBold)
                    r.delta?.let { Text(it.text, toneColor(it.tone, c.textSecondary), 12, weight = FontWeight.Medium) }
                }
            }
            r.note?.let { Text(it, c.textSecondary, 12, maxLines = 2) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(r.time?.let { (it.label ?: "") + timeText(it) } ?: "", c.textSecondary, 11, Modifier.weight(1f))
                if (canOpen) Icon(if (open) "chevron-up" else "chevron-down", c.textSecondary, 14.dp)
            }
        }
        if (open) {
            if (hasSpark) Sparkline(r.spark, Modifier.fillMaxWidth().height(SPARK_OPEN).padding(vertical = 4.dp))
            if (r.detail.isNotEmpty()) PvNodes(r.detail)
            r.links.forEach { PvLinkText(it.label, it.url) }
        }
        if (r.toggle != null || r.actions.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            r.toggle?.let { PvToggleView(it) }
            r.actions.forEach { PvButton(it) }
        }
    }
}

@Composable
private fun PvToggleView(t: PvToggle) {
    val host = LocalPvHost.current
    var on by remember(t.on) { mutableStateOf(t.on) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        FlatSwitch(on) { v ->
            on = v
            host.act(t.action, mapOf("on" to v)) { ok -> if (!ok) on = !v }
        }
        Spacer(Modifier.width(6.dp))
        Text(t.action.label, Aioa.colors.textSecondary, 12)
    }
}

/** 分组树: 一层层折叠, 组头显示汇总; 展开状态只记在本机, 数据刷新不丢。 */
@Composable
internal fun PvTree(nodes: List<PvTreeNode>, empty: String?) {
    if (nodes.isEmpty()) return Text(empty ?: "暂无", Aioa.colors.textSecondary, 13, Modifier.padding(vertical = 8.dp))
    var open by rememberSaveable { mutableStateOf(PvFmt.treeOpen(nodes).toList()) }
    val shown = open.toSet()
    val flip = { id: String -> open = if (id in shown) open - id else open + id }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) { nodes.forEach { PvGroup(it, 1, shown, flip) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PvGroup(g: PvTreeNode, level: Int, open: Set<String>, flip: (String) -> Unit) {
    val c = Aioa.colors
    val on = g.id in open
    Column(Modifier.fillMaxWidth().padding(start = INDENT * (level - 1)), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Column(Modifier.fillMaxWidth().clip(ROW_SHAPE).pressable { flip(g.id) }.background(c.surfaceAlt).padding(horizontal = 10.dp, vertical = 8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (on) "chevron-down" else "chevron-right", c.textSecondary, 14.dp)
                Spacer(Modifier.width(6.dp))
                Text(g.title, c.text, 14, Modifier.weight(1f, fill = false), FontWeight.SemiBold)
                g.badges.forEach { Spacer(Modifier.width(6.dp)); SoftTag(it.text, toneColor(it.tone, c.textSecondary)) }
            }
            if (g.summary.isNotEmpty()) FlowRow(Modifier.padding(start = 20.dp, top = 2.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                g.summary.forEach { cell ->
                    Row {
                        Text("${cell.label} ", c.textSecondary, 12)
                        Text(cellText(cell), toneColor(cell.tone, c.textSecondary), 12, weight = FontWeight.Medium)
                    }
                }
            }
        }
        if (on) {
            g.children.forEach { PvGroup(it, level + 1, open, flip) }
            if (g.rows.isNotEmpty()) Column(Modifier.padding(start = INDENT)) { PvRows(g.rows, null) }
        }
    }
}
