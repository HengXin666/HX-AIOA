package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private const val DIM_ALPHA = 0.55f
private const val SEP = " · "
internal const val PV_ICON_OPEN = "chevron-up"
internal const val PV_ICON_CLOSED = "chevron-down"
private const val SUB_LINES = 2
private val INDENT = 16.dp
private val SPARK_OPEN = 64.dp
private val CHEVRON = 14.dp

/** 列表: 与总览 / 设置页同一种分组列表 (ListGroup + HomeRow), 收起只有名称, 要比较的一行和值; 其余点开看。 */
@Composable
internal fun PvRows(rows: List<PvRow>, empty: String?) {
    if (rows.isEmpty()) return PvEmptyText(empty)
    ListGroup { rows.forEachIndexed { i, r -> PvRowItem(r, divider = i > 0) } }
}

@Composable
internal fun PvEmptyText(text: String?) = Text(text ?: "暂无", Aioa.colors.textSecondary, 13, Modifier.padding(vertical = 8.dp))

private fun canOpen(r: PvRow) = r.detail.isNotEmpty() || r.links.isNotEmpty() || r.spark.size > 1 || r.toggle != null || r.actions.isNotEmpty() || r.subtitle != null || r.delta != null

/** 一行: 左名称 + 次行 (note, 没有才用 subtitle), 右当前值与标签; 点开整宽走势, 变化, 来源, 报价链接与操作。 */
@Composable
private fun PvRowItem(r: PvRow, divider: Boolean, indent: Int = 0) {
    var open by rememberSaveable(r.id) { mutableStateOf(false) }
    val openable = canOpen(r)
    val sub = r.note ?: r.subtitle.orEmpty()
    Box(Modifier.padding(start = INDENT * indent).alpha(if (r.dim) DIM_ALPHA else 1f)) {
        HomeRow(
            r.title, sub, divider = divider,
            end = { PvRowEnd(r, if (openable) open else null) },
            onClick = if (openable) ({ open = !open }) else null,
            subLines = SUB_LINES,
            extra = if (open) ({ PvRowOpen(r) }) else null,
        )
    }
}

@Composable
private fun PvRowEnd(r: PvRow, open: Boolean?) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(r.value ?: "--", toneColor(r.tone), 15, weight = FontWeight.SemiBold)
        open?.let { Icon(if (it) PV_ICON_OPEN else PV_ICON_CLOSED, c.textSecondary, CHEVRON) }
    }
    if (r.badges.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { r.badges.forEach { SoftTag(it.text, toneColor(it.tone, c.textSecondary)) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.PvRowOpen(r: PvRow) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (r.spark.size > 1) Sparkline(r.spark, Modifier.fillMaxWidth().height(SPARK_OPEN).padding(vertical = 4.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            r.delta?.let { Text(it.text, toneColor(it.tone, c.textSecondary), 12, weight = FontWeight.Medium) }
            r.time?.let { Text((it.label ?: "") + timeText(it), c.textSecondary, 12) }
        }
        // 收起时次行已经是 note, 来源 (商城 · 店铺) 只在这里出现
        if (r.note != null) r.subtitle?.let { Text(it, c.textSecondary, 12, maxLines = 2) }
        if (r.detail.isNotEmpty()) PvNodes(r.detail)
        r.links.forEach { PvLinkText(it.label, it.url) }
        if (r.toggle != null || r.actions.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            r.toggle?.let { PvToggleView(it) }
            r.actions.forEach { PvButton(it, small = true) }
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

/** 分组树: 每个顶层组一张分组列表, 组头是一行 (汇总在次行), 子组与行接在同一张卡里; 展开状态只记在本机, 数据刷新不丢。 */
@Composable
internal fun PvTree(nodes: List<PvTreeNode>, empty: String?) {
    if (nodes.isEmpty()) return PvEmptyText(empty)
    var open by rememberSaveable { mutableStateOf(PvFmt.treeOpen(nodes).toList()) }
    val shown = open.toSet()
    val flip = { id: String -> open = if (id in shown) open - id else open + id }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
        nodes.forEach { g -> ListGroup { PvGroup(g, 0, first = true, shown, flip) } }
    }
}

@Composable
private fun PvGroup(g: PvTreeNode, indent: Int, first: Boolean, open: Set<String>, flip: (String) -> Unit) {
    val c = Aioa.colors
    val on = g.id in open
    val sub = g.summary.map { "${it.label} ${cellText(it)}" }.joinToString(SEP)
    Box(Modifier.padding(start = INDENT * indent)) {
        HomeRow(g.title, sub, divider = !first, onClick = { flip(g.id) }, end = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                g.badges.forEach { SoftTag(it.text, toneColor(it.tone, c.textSecondary)) }
                Icon(if (on) PV_ICON_OPEN else PV_ICON_CLOSED, c.textSecondary, CHEVRON)
            }
        })
    }
    if (!on) return
    g.children.forEach { PvGroup(it, indent + 1, first = false, open, flip) }
    g.rows.forEach { PvRowItem(it, divider = true, indent = indent + 1) }
}
