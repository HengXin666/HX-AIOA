package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

private const val TICK_MS = 1000L
private const val SOFT_ALPHA = 0.12f
private val SHAPE = RoundedCornerShape(HxUi.Radius.lg)
private val STAT_MIN = 96.dp
private val TABLE_CELL = 96.dp

internal val LocalPvHost = staticCompositionLocalOf<PvHost> { error("没有插件界面宿主") }
// 每秒走的现在: 只有显示时刻的格子读它, 其余不跟着重组
internal val LocalPvNow = compositionLocalOf { 0L }

@Composable
internal fun toneColor(tone: String?, fallback: Color = Aioa.colors.text): Color {
    val c = Aioa.colors
    return when (tone) {
        "muted" -> c.textSecondary
        "primary" -> c.accent
        "success" -> c.success
        "warning" -> c.warning
        "danger" -> c.danger
        else -> fallback
    }
}

@Composable
internal fun timeText(t: PvTime): String {
    val host = LocalPvHost.current
    return PvFmt.time(t, LocalPvNow.current.takeIf { it > 0 } ?: host.now(), host::local)
}

@Composable
internal fun cellText(cell: PvCell): String = cell.time?.let { timeText(it) } ?: cell.value ?: "-"

/** 插件界面 (#209): 服务端插件给的组件树, 与 Web 的 ui/pview 同一套组件。 */
@Composable
fun PluginViewBody(view: PluginView, host: PvHost) {
    val now by produceState(host.now(), host) {
        while (true) {
            delay(TICK_MS)
            value = host.now()
        }
    }
    CompositionLocalProvider(LocalPvHost provides host, LocalPvNow provides now) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            view.title?.let { Text(it, Aioa.colors.text, 15, weight = FontWeight.SemiBold) }
            PvNodes(view.nodes)
        }
    }
}

@Composable
internal fun PvNodes(nodes: List<PvNode>) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) { nodes.forEach { PvNodeView(it) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PvNodeView(n: PvNode) {
    val c = Aioa.colors
    when (n) {
        is PvNode.Section -> PvSection(n)
        is PvNode.Text -> Paragraph(n.text, toneColor(n.tone), when (n.size) { "s" -> 12; "l" -> 16; else -> 14 })
        is PvNode.Stats -> AdaptiveGrid(n.items, minCell = STAT_MIN, maxCols = n.items.size) { cell ->
            StatTile(null, cellText(cell), cell.label, Modifier.fillMaxWidth(), toneColor(cell.tone))
        }
        is PvNode.Kv -> FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            n.items.forEach { cell ->
                Row {
                    Text("${cell.label} ", c.textSecondary, 12)
                    Text(cellText(cell), toneColor(cell.tone, c.textSecondary), 12)
                }
            }
        }
        is PvNode.Rows -> PvRows(n.rows, n.empty)
        is PvNode.Tree -> PvTree(n.nodes, n.empty)
        is PvNode.Progress -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val tone = toneColor(n.tone, c.accent)
                if (n.live) LiveDot(tone, 6.dp) else Dot(tone)
                Spacer(Modifier.width(6.dp))
                Text("第 ${n.i} / ${n.n} 项", c.text, 13, weight = FontWeight.Medium)
                n.label?.let { Spacer(Modifier.width(8.dp)); Text(it, c.textSecondary, 13, Modifier.weight(1f)) }
            }
            ProgressBar(if (n.n > 0) n.i.toFloat() / n.n else 0f)
        }
        is PvNode.Table -> Column(Modifier.horizontalScroll(rememberScrollState())) {
            Row { n.cols.forEach { Text(it, c.textSecondary, 12, Modifier.width(TABLE_CELL), FontWeight.Medium) } }
            n.rows.forEach { r -> Row(Modifier.padding(top = 4.dp)) { r.forEach { Text(it, c.text, 13, Modifier.width(TABLE_CELL)) } } }
        }
        is PvNode.Image -> PvLinkText(n.alt?.let { "图片: $it" } ?: "查看图片", n.url)
        is PvNode.Link -> PvLinkText(n.label, n.url)
        is PvNode.Actions -> FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) { n.items.forEach { PvButton(it) } }
        is PvNode.Form -> PvForm(n)
        is PvNode.Banner -> {
            val tone = toneColor(n.tone, c.accent)
            Column(Modifier.fillMaxWidth().clip(SHAPE).background(tone.copy(alpha = SOFT_ALPHA)).padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                n.title?.let { Text(it, tone, 14, weight = FontWeight.SemiBold) }
                Paragraph(n.text, c.text, 13)
                n.action?.let { PvButton(it) }
            }
        }
        is PvNode.Empty -> Paragraph(n.text, toneColor(n.tone, c.textSecondary), 13, modifier = Modifier.padding(vertical = 8.dp))
    }
}

/** 分区: 与列表同一种分组卡, 标题是一行 (summary 在次行); fold 的默认收起, 点标题展开。 */
@Composable
private fun PvSection(n: PvNode.Section) {
    var open by rememberSaveable(n.title) { mutableStateOf(!n.fold) }
    val c = Aioa.colors
    ListGroup {
        n.title?.let { t ->
            HomeRow(t, if (open) "" else n.summary.orEmpty(), onClick = if (n.fold) ({ open = !open }) else null, end = {
                if (n.fold) Icon(if (open) PV_ICON_OPEN else PV_ICON_CLOSED, c.textSecondary, 14.dp)
            })
        }
        if (open) Column(Modifier.padding(start = 14.dp, end = 14.dp, top = if (n.title == null) 12.dp else 0.dp, bottom = 12.dp)) { PvNodes(n.nodes) }
    }
}

@Composable
internal fun PvLinkText(label: String, url: String) {
    val c = Aioa.colors
    val host = LocalPvHost.current
    Row(Modifier.widthIn(max = 520.dp).pressable { host.open(url) }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, c.accent, 13, Modifier.weight(1f, fill = false))
        Spacer(Modifier.width(4.dp))
        Icon("external-link", c.textSecondary, 13.dp)
    }
}
