package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 插件列表与树 -> KitRowGroup / KitRow / KitTree
private const val NO_VALUE = "--"
private val SPARK_OPEN = 64.dp

/** 列表: 收起只有名称, 次行 (note, 没有才 subtitle), facts 与右侧值; 其余点开看。flat: 已在块里, 不再套板。 */
@Composable
internal fun PvRows(rows: List<PvRow>, empty: String?, flat: Boolean = false) {
    if (rows.isEmpty()) return KitQuiet(empty ?: "暂无")
    if (flat) rows.forEach { r -> PvRowItem(r) } else KitRowGroup { rows.forEach { r -> PvRowItem(r) } }
}

// pin 行 (#612) 的动作已常显在行下, 不再给 ⌄ 就地展开: 一行只有一种点法, 与 Web 一致
private fun canOpen(r: PvRow) = !r.pin && (r.detail.isNotEmpty() || r.links.isNotEmpty() || r.spark.size > 1 || r.toggle != null || r.actions.isNotEmpty() || r.subtitle != null || r.delta != null)

@Composable
private fun PvRowItem(r: PvRow, indent: Int = 0) {
    var open by rememberSaveable(r.id) { mutableStateOf(false) }
    val openable = canOpen(r)
    KitRow(
        r.title, r.note ?: r.subtitle.orEmpty(), indent = indent, dim = r.dim, subLines = 2,
        value = r.value ?: r.meta ?: NO_VALUE.takeIf { r.stars == null && r.kbd.isEmpty() }, status = r.meta.takeIf { r.value != null }.orEmpty(), valueTone = kitTone(r.tone), tags = r.badges.map { KitTag(it.text, kitTone(it.tone).takeIf { t -> t != KitTone.Default } ?: KitTone.Muted, it.live) },
        facts = facts(r.facts), open = if (openable) open else null, onClick = if (openable) ({ open = !open }) else null,
        detail = { PvRowOpen(r) },
        below = if (r.pin) ({ PvPinned(r.actions) }) else null,
        // #2351: 行首缩略图, 右侧只读星级 (有星级时不画 "--")
        // 1.13: 没有缩略图时行首是 lead (图标 / 头像 / 语气点), 没有星级时尾部是快捷键
        lead = r.cover?.let { c -> { KitThumb(c.url, c.shape) } } ?: r.lead?.let { l -> { PvLeadView(l) } },
        end = r.stars?.let { st -> { KitStars(st.value, st.max) } } ?: r.kbd.takeIf { it.isNotEmpty() }?.let { k -> { KitKbd(k) } },
    )
}

/** 点开后: 整宽走势, 变化与时刻, 来源, 详情节点, 链接, 开关与操作。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.PvRowOpen(r: PvRow) {
    val c = Aioa.colors
    val host = LocalPvHost.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (r.spark.size > 1) Sparkline(r.spark, Modifier.fillMaxWidth().height(SPARK_OPEN).padding(vertical = 4.dp))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            r.delta?.let { Text(it.text, kitTone(it.tone).color(c.textSecondary), 12, weight = FontWeight.Medium) }
            r.time?.let { Text((it.label ?: "") + timeText(it), c.textSecondary, 12) }
        }
        // 收起时次行已经是 note, 来源 (商城 · 店铺) 只在这里出现
        if (r.note != null) r.subtitle?.let { Text(it, c.textSecondary, 12, maxLines = 2) }
        if (r.detail.isNotEmpty()) PvNodes(r.detail)
        r.links.forEach { KitLink(it.label, { host.open(it.url) }) }
        val acts = if (r.pin) emptyList() else r.actions
        if (r.toggle != null || acts.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            r.toggle?.let { PvToggleView(it) }
            acts.forEach { KitButtonView(pvButton(it, host), small = true) }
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

// 叶子 key = 组 id + 行序号, 画的时候从 rows 里找回那一行
private fun leafKey(group: String, i: Int) = "$group\n$i"

@Composable
private fun kitNodes(nodes: List<PvTreeNode>, rows: MutableMap<String, PvRow>): List<KitNode> = nodes.map { g ->
    val leaves = g.rows.mapIndexed { i, r -> leafKey(g.id, i).also { rows[it] = r } }
    KitNode(g.id, g.title, facts(g.summary), g.badges.map { KitTag(it.text, kitTone(it.tone).takeIf { t -> t != KitTone.Default } ?: KitTone.Muted) }, kitNodes(g.children, rows), leaves)
}

/** 分组树: 展开状态只记在本机, 数据刷新不丢。 */
@Composable
internal fun PvTree(nodes: List<PvTreeNode>, empty: String?) {
    if (nodes.isEmpty()) return KitQuiet(empty ?: "暂无")
    var open by rememberSaveable { mutableStateOf(PvFmt.treeOpen(nodes).toList()) }
    val shown = open.toSet()
    val rows = HashMap<String, PvRow>()
    KitTree(kitNodes(nodes, rows), shown, { id -> open = if (id in shown) open - id else open + id }) { key, indent ->
        rows[key]?.let { PvRowItem(it, indent = indent) }
    }
}
