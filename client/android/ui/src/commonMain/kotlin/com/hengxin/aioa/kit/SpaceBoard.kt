package com.hengxin.aioa.kit

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

private const val SECONDS_PER_MINUTE = 60
private val PANEL_MIN_CELL = 170.dp
private val ITEM_MIN_CELL = 130.dp

// 窄组件 (数值, 环形, 按钮) 并排, 其余占满面板宽度
private val NARROW = setOf(ItemType.VALUE, ItemType.SPARKLINE, ItemType.RING, ItemType.BUTTON)
private const val WIDE_SPAN = 99

/**
 * 工作台: 顶部切换多个工作台, 面板按 schema 的顺序与宽度排; 与 Web 端同一份 schema 与同一套组件。
 * 不在手机上手动挪面板, 调宽度 (#214: 旧的 "编辑布局" 放大缩小已去掉, Web 也没有); 布局由下发方定。
 */
@Composable
fun SpaceBoard(
    spaces: List<Space>,
    currentId: String?,
    source: SpaceSource,
    handler: SpaceHandler,
    onPick: (String) -> Unit,
) {
    val c = Aioa.colors
    val shown = spaces.filter { !it.layout.hidden }
    if (shown.isEmpty()) {
        Card { StateBody(if (source.ready) CardState.Empty else CardState.Loading, "还没有工作台, Agent 可通过接口下发") {} }
        return
    }
    val cur = shown.firstOrNull { it.id == currentId } ?: shown.first()
    if (shown.size > 1) {
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            shown.forEach { s -> Chip(s.title, s.id == cur.id) { onPick(s.id) } }
        }
    }
    val panels = cur.orderedPanels()
    AdaptiveGrid(panels, minCell = PANEL_MIN_CELL, span = { cur.sizeOf(it).span }, maxCols = PanelSize.Full.span) { panel ->
        PanelCard(cur, panel, source, handler)
    }
}

// 插件界面 (plugin_view) 自带 Kit 件排版: 面板只给一行标题, 不再套一层卡片与 "实时" 字样
private fun SpacePanel.pluginOnly(): Boolean = items.isNotEmpty() && items.all { it.type == ItemType.PLUGIN_VIEW }

@Composable
private fun PanelCard(space: Space, panel: SpacePanel, source: SpaceSource, handler: SpaceHandler) {
    val c = Aioa.colors
    if (panel.pluginOnly()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val own = panel.items.size == 1 && panel.items[0].str("plugin")?.let(source::ownsHead) == true
            if (panel.title.isNotBlank() && !own) Text(panel.title, c.text, 15, weight = FontWeight.SemiBold)
            panel.items.forEach { SpaceItemView(space, panel, it, source, handler) }
        }
        return
    }
    Card {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(panel.icon ?: "layout-dashboard", c.textSecondary, 16.dp)
            Spacer(Modifier.width(6.dp))
            Text(panel.title, c.text, 15, Modifier.weight(1f), FontWeight.SemiBold)
            Text(panel.everySec?.let { "每 ${it / SECONDS_PER_MINUTE} 分钟" } ?: "实时", c.textSecondary, 11)
        }
        AdaptiveGrid(panel.items, minCell = ITEM_MIN_CELL, span = { if (it.type in NARROW) 1 else WIDE_SPAN }) { item ->
            Column(Modifier.padding(vertical = 2.dp)) { SpaceItemView(space, panel, item, source, handler) }
        }
    }
}
