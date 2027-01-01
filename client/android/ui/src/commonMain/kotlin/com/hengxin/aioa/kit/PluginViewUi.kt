package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

// 插件界面渲染器 (#209 #214): 只做节点 -> AIOA Kit 件的映射, 不自己拼容器
private const val TICK_MS = 1000L

internal val LocalPvHost = staticCompositionLocalOf<PvHost> { error("没有插件界面宿主") }

private const val FLASH_MS = 1600L

/** 同页卡片的位置 (#637): 卡片按 id 登记, 需要你看的行点了滚到它并描一圈 FLASH_MS。 */
internal class PvTargets {
    val reqs = mutableMapOf<String, BringIntoViewRequester>()
    var flash by mutableStateOf<String?>(null)

    suspend fun reveal(id: String) {
        val req = reqs[id] ?: return
        req.bringIntoView()
        flash = id
        delay(FLASH_MS)
        if (flash == id) flash = null
    }
}

internal val LocalPvTargets = staticCompositionLocalOf { PvTargets() }
// 每秒走的现在: 只有显示时刻的格子读它, 其余不跟着重组
internal val LocalPvNow = compositionLocalOf { 0L }

internal fun kitTone(tone: String?): KitTone = KitTone.entries.firstOrNull { it.key == tone } ?: KitTone.Default

@Composable
internal fun timeText(t: PvTime): String {
    val host = LocalPvHost.current
    return PvFmt.time(t, LocalPvNow.current.takeIf { it > 0 } ?: host.now(), host::local)
}

@Composable
internal fun cellText(cell: PvCell): String = cell.time?.let { timeText(it) } ?: cell.value ?: "-"

@Composable
internal fun facts(cells: List<PvCell>): List<KitFact> = cells.map { KitFact(it.label, cellText(it), kitTone(it.tone)) }

/** 插件界面 (#209): 服务端插件给的组件树, 画成主应用同一批 Kit 件 (与 Web ui/kit 同名)。 */
@Composable
fun PluginViewBody(view: PluginView, host: PvHost) {
    val now by produceState(host.now(), host) {
        while (true) {
            delay(TICK_MS)
            value = host.now()
        }
    }
    val targets = remember { PvTargets() }
    CompositionLocalProvider(LocalPvHost provides host, LocalPvNow provides now, LocalPvTargets provides targets) {
        PvAccent(view.accent) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                view.title?.let { Text(it, Aioa.colors.text, 15, weight = FontWeight.SemiBold) }
                PvNodes(view.nodes)
            }
        }
    }
}

@Composable
internal fun PvNodes(nodes: List<PvNode>) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) { nodes.forEach { PvNodeView(it) } }
}

@Composable
private fun PvNodeView(n: PvNode) {
    val host = LocalPvHost.current
    when (n) {
        is PvNode.Section -> if (n.fold && n.title != null) KitFold(n.title, n.summary) { PvInCard { PvNodes(n.nodes) } }
        // 1.13 head: 头部图标, 标签, 计数与右上动作 (PluginViewV113.kt)
        else if (n.title != null && n.hasHead()) PvHeadSection(n)
        // 只装列表的段: 行直接贴在块里, 不在卡片里再套一层板 (与 Web 同)
        else if (n.title != null && n.nodes.isNotEmpty() && n.nodes.all { it is PvNode.Rows && it.rows.isNotEmpty() }) KitBlock(n.title, flush = true) { n.nodes.forEach { PvRows((it as PvNode.Rows).rows, it.empty, flat = true) } }
        else KitBlock(n.title) { PvInCard { PvNodes(n.nodes) } }
        is PvNode.Text -> KitText(n.text, size = textSize(n.size), color = kitTone(n.tone).color())
        is PvNode.Stats -> KitStats(n.items.map { KitStat(cellText(it), it.label, kitTone(it.tone)) })
        is PvNode.Kv -> PvKv(n)
        is PvNode.Rows -> PvRows(n.rows, n.empty)
        is PvNode.Tree -> PvTree(n.nodes, n.empty)
        is PvNode.Progress -> KitSteps(n.i, n.n, label = n.label, tone = kitTone(n.tone).takeIf { it != KitTone.Default } ?: KitTone.Primary, live = n.live)
        is PvNode.Table -> KitTable(n.cols, n.rows)
        is PvNode.Image -> KitMedia(n.url, host::open, alt = n.alt, onView = { host.view(it, n.alt) })
        is PvNode.Link -> KitLink(n.label, { host.open(n.url) })
        is PvNode.Actions -> if (n.block) PvBlockActions(n.items, host) else PvActions(n.items, host)
        is PvNode.Form -> PvForm(n)
        is PvNode.Banner -> KitNotice(n.text, kitTone(n.tone), title = n.title, action = n.action?.let { a -> { KitActions(listOf(pvButton(a, host)), small = true) } })
        is PvNode.Empty -> PvEmpty(n)
        is PvNode.Tabs -> PvTabs(n)
        is PvNode.Cards -> PvCards(n)
        is PvNode.Group -> PvGroup(n)
        is PvNode.Rail -> PvRail(n)
        is PvNode.Chips -> if (n.counted()) PvChipCounts(n) else KitChipList(n.items, title = n.title, path = n.path, peek = n.peek ?: KIT_PEEK)
        is PvNode.Attention -> PvAttention(n)
        is PvNode.Digest -> PvDigest(n)
        is PvNode.Posters -> PvPosters(n)
        is PvNode.Grid -> PvGrid(n)
        is PvNode.Flow -> PvFlow(n)
        is PvNode.Bars -> PvBars(n)
        is PvNode.Heat -> PvHeat(n)
        is PvNode.Kanban -> PvKanban(n)
        // #2351 富节点
        is PvNode.Hero -> PvHero(n)
        is PvNode.Rating -> PvRatingView(n.body)
        is PvNode.Sheet -> PvSheet(n)
        // 1.13 (P3): 指标, 计量, 状态, 分段, 代码, 时间线等 (PluginViewV113.kt)
        is PvV113 -> PvV113View(n)
    }
}

private fun textSize(s: String?) = when (s) {
    "s" -> KitTextSize.S
    "l" -> KitTextSize.L
    else -> KitTextSize.M
}

/** 标签页: 选中页按页 id 记在本机, 数据刷新不丢。 */
@Composable
private fun PvTabs(n: PvNode.Tabs) {
    if (n.items.isEmpty()) return
    var sel by rememberSaveable(n.items.joinToString { it.id }) { mutableStateOf(n.items.first().id) }
    if (n.items.any { it.icon != null }) return PvIconTabs(n.items, sel) { sel = it }
    KitTabs(n.items.map { KitTab(it.id, it.title, it.count ?: it.badge) }, sel, { sel = it }) { id ->
        n.items.firstOrNull { it.id == id }?.let { PvNodes(it.nodes) }
    }
}

/** 带图标的标签页 (1.13 tabx): KitTab 没有图标, 选择片换成 Chip 的带图标写法, 其余同 KitTabs (可横滑, 换页交叉淡入)。 */
@Composable
private fun PvIconTabs(items: List<PvTab>, sel: String, onSelect: (String) -> Unit) {
    val cur = items.firstOrNull { it.id == sel } ?: items.first()
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(TABS_GAP)) {
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items.forEach { t -> Chip(listOfNotNull(t.title, t.count ?: t.badge).joinToString(" "), t.id == cur.id, t.icon) { onSelect(t.id) } }
        }
        KitSwap(cur.id, Modifier.fillMaxWidth(), label = "pv-tabs") { id ->
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(TABS_GAP)) { items.firstOrNull { it.id == id }?.let { PvNodes(it.nodes) } }
        }
    }
}

private val TABS_GAP = 10.dp

/** 动作 -> KitButton: 执行交给宿主, 回调结束解除禁用。 */
internal fun pvButton(a: PvAction, host: PvHost, form: (() -> Map<String, Any>)? = null) =
    KitButton(a.label, kitTone(a.tone), a.confirm, a.icon) { done -> host.act(a, form?.invoke()) { done() } }
