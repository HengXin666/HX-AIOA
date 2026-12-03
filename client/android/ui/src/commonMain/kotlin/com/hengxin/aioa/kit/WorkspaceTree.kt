// HX-UI: Tree。切换工作区弹层 (#255 §5.2, #256): 分段筛选 (全部 / 我参与的 / 星标 / 最近) + 工作区树。
// 工作区有几种: 全部会话, 消息域 (展开到群与单聊), 插件空间 (展开到面板); 星标打在工作区上, 星标筛选仍是同一棵树。
// 排法照 qqnt-liuli-theme 联系人分组头 (layout.css 480-497: 圆角 10, 外边距 0 6, 按下 brand 8%) 与 dsh treeitem (选中底 + 左 3x18 条 + 光, 入场 rise 450ms); 行高 56 / 前导 36 / 字 15 与 12 照仓库 HomeRow。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val PAD = 20.dp
private val ROW_MARGIN = 6.dp
private val INDENT = 32.dp
private val CHEVRON = 14.dp
private val LEAF_LEAD = 36.dp
private val GUIDE = 1.dp
private val BAR_W = 3.dp
private val BAR_H = 18.dp
private const val ROW_SP = 15
private const val META_SP = 12
private const val GUIDE_ALPHA = 0.16f

/** 筛选。 */
enum class WsFilter(val label: String) { ALL("全部"), MINE("我参与的"), STARRED("星标"), RECENT("最近") }

/** 工作区的种类: 全部会话, 消息域, 插件空间。 */
enum class WsKind { ALL, DOMAIN, SPACE }

/** 工作区下的一项: 域里是会话 (群或单聊), 插件空间里是面板 (icon 给了就画图标, 否则调用方画头像)。 */
data class WsLeaf(val key: String, val title: String, val meta: String, val icon: String? = null)

/**
 * 一个工作区。mine: 调用方按仓库的参与关系算 (见 App SwitchSheet); latest: 最近一条的时间戳, 给 "最近" 排序。
 */
data class WsNode(
    val id: String, val kind: WsKind, val name: String, val leaves: List<WsLeaf>, val count: Int,
    val starred: Boolean, val current: Boolean, val mine: Boolean, val latest: Long,
)

/** 筛选后的树根: 全部原样, 我参与的只留 mine, 星标只留星标 (同样能展开), 最近按 latest 倒序。"全部会话" 只在 全部 里。 */
fun wsVisible(nodes: List<WsNode>, filter: WsFilter): List<WsNode> = when (filter) {
    WsFilter.ALL -> nodes
    WsFilter.MINE -> nodes.filter { it.kind != WsKind.ALL && it.mine }
    WsFilter.STARRED -> nodes.filter { it.kind != WsKind.ALL && it.starred }
    WsFilter.RECENT -> nodes.filter { it.kind != WsKind.ALL }.sortedByDescending { it.latest }
}

/** 弹层的整块内容 (不含标题): 分段筛选与树。 */
@Composable
fun WorkspaceTree(
    nodes: List<WsNode>,
    filter: WsFilter,
    onFilter: (WsFilter) -> Unit,
    expanded: Set<String>,
    onExpand: (String) -> Unit,
    onStar: (String) -> Unit,
    onPick: (String) -> Unit,
    onOpen: (String, WsLeaf) -> Unit,
    face: @Composable (WsLeaf, Dp) -> Unit,
) {
    LiuliSeg(WsFilter.entries, filter, { it.label }, onFilter, Modifier.padding(horizontal = PAD, vertical = 8.dp))
    val shown = wsVisible(nodes, filter)
    if (shown.isEmpty()) KitQuiet(if (filter == WsFilter.STARRED) "还没有星标的工作区, 点行尾的星收藏" else "没有符合的工作区", Modifier.padding(horizontal = PAD, vertical = 12.dp))
    Column {
        shown.forEach { n ->
            val open = n.id in expanded && n.leaves.isNotEmpty()
            WsRow(n, open, { onExpand(n.id) }, { onPick(n.id) }) { onStar(n.id) }
            AnimatedVisibility(open, enter = expandVertically(liuliToggle()) + fadeIn(liuliToggle()), exit = shrinkVertically(liuliToggle()) + fadeOut(liuliToggle())) {
                Column { n.leaves.forEach { leaf -> WsLeafRow(leaf, { face(leaf, LEAF_LEAD) }) { onOpen(n.id, leaf) } } }
            }
        }
    }
}

/** 工作区行: 箭头 | 名字 | 数量 | 当前 ✓ | 星标。当前的是选中态 (primaryContainer + 左 3x18 条 + card-shadow)。 */
@Composable
private fun WsRow(n: WsNode, open: Boolean, onExpand: () -> Unit, onPick: () -> Unit, onStar: () -> Unit) {
    var pressed by remember { mutableStateOf(false) }
    val turn = liuliTurn(open)
    val shape = RoundedCornerShape(Liuli.radiusSm)
    WithLiuli(if (n.current) LiuliRecipes.selected else LiuliRecipes.row, shape) { skin, engine ->
        val c = Aioa.colors
        val ink = if (n.current && !engine) c.onPrimaryContainer else c.text
        val fill = if (n.current && !engine) Modifier.background(c.primaryContainer) else Modifier
        val bar = if (n.current) Modifier.drawBehind {
            val h = BAR_H.toPx()
            drawRoundRect(ink, Offset(0f, (size.height - h) / 2), Size(BAR_W.toPx(), h), CornerRadius(BAR_W.toPx()))
        } else Modifier
        Row(
            Modifier.fillMaxWidth().padding(horizontal = ROW_MARGIN).then(skin).clip(shape).then(fill).then(bar)
                .background(liuliStateTint(pressed, ms = LiuliMotion.FAST_MS, color = liuliHoverInk()))
                .pressState({ pressed = it }, onPick).height(AioaSize.row).padding(end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.width(INDENT).height(AioaSize.row).pressState({}, onExpand), contentAlignment = Alignment.Center) {
                if (n.leaves.isNotEmpty()) Icon("chevron-down", c.textSecondary, CHEVRON, Modifier.rotate(turn))
            }
            Text(n.name, ink, ROW_SP, Modifier.weight(1f), weight = if (n.current) FontWeight.SemiBold else FontWeight.Medium)
            Text("${n.count}", c.textSecondary, META_SP)
            Spacer(Modifier.width(6.dp))
            if (n.current) Icon("check", ink, 18.dp)
            if (n.kind != WsKind.ALL) LiuliStar(n.starred, onStar) else Spacer(Modifier.width(8.dp))
        }
    }
}

/** 叶子: 缩进引导线 + 前导 36 + 名字 15 + 元信息 12; 展开时逐个从下浮上来 (liuli-treeitem-rise)。 */
@Composable
private fun WsLeafRow(leaf: WsLeaf, face: @Composable () -> Unit, onOpen: () -> Unit) {
    var pressed by remember { mutableStateOf(false) }
    WithLiuli(LiuliRecipes.row, RoundedCornerShape(Liuli.radiusSm)) { skin, _ ->
    val c = Aioa.colors
    val line = c.text.copy(alpha = GUIDE_ALPHA)
    Row(
        Modifier.liuliRise().fillMaxWidth().padding(horizontal = ROW_MARGIN).then(skin)
            .drawBehind { val x = (INDENT / 2).toPx(); drawLine(line, Offset(x, 0f), Offset(x, size.height), GUIDE.toPx()) }
            .clip(RoundedCornerShape(Liuli.radiusSm)).background(liuliStateTint(pressed, ms = LiuliMotion.FAST_MS, color = liuliHoverInk()))
            .pressState({ pressed = it }, onOpen).height(AioaSize.row).padding(start = INDENT, end = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (leaf.icon != null) GlassGlyph(leaf.icon, size = LEAF_LEAD) else face()
        Text(leaf.title, c.text, ROW_SP, Modifier.weight(1f))
        if (leaf.meta.isNotEmpty()) Text(leaf.meta, c.textSecondary, META_SP)
    }
    }
}
