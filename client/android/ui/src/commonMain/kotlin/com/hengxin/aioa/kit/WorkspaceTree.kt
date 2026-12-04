// HX-UI: Tree。切换项目弹层 (#309): 只列两层, 工作区 (文件夹, 只做分组) → 项目; 域和群在进项目后的首页里。
// 树顶固定行 (总线, 私聊, 未归类) 与项目行同形; 星标只在项目行上, 工作区没有星标。
// 排法照 qqnt-liuli-theme 联系人分组头 (layout.css 480-497: 圆角 10, 外边距 0 6, 按下 brand 8%) 与 dsh treeitem (选中底 + 左 3x18 条 + 光); 行高 56 / 前导 36 / 字 15 与 12 照仓库 HomeRow。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val PAD = 20.dp
private val ROW_MARGIN = 6.dp
private val LEAD = 36.dp
private val BAR_W = 3.dp
private val BAR_H = 18.dp
private const val ROW_SP = 15
private const val META_SP = 12

/** 筛选。 */
enum class WsFilter(val label: String) { ALL("全部"), MINE("我参与的"), STARRED("星标"), RECENT("最近") }

/** 弹层顶部页签。 */
enum class WsTab(val label: String) { PROJECTS("项目"), PLUGINS("插件") }

/**
 * 一个项目行 (树顶固定行也是它)。note 是次行 (群数, 未加入); tag 是可见性标签; pending 显示 "等审批";
 * starable 为假时不画星 (总线, 未归类); latest 给 "最近" 排序。
 */
data class WsProject(
    val id: String,
    val name: String,
    val icon: String,
    val note: String,
    val tag: String? = null,
    val pending: Boolean = false,
    val joined: Boolean = true,
    val starred: Boolean = false,
    val starable: Boolean = true,
    val current: Boolean = false,
    val latest: Long = 0L,
)

/** 一个工作区 (文件夹): 只是分组标题, 没有星标。 */
data class WsGroup(val id: String, val name: String, val projects: List<WsProject>)

/** 整棵树: 固定行在上, 再是各工作区。 */
data class WsTree(val fixed: List<WsProject>, val groups: List<WsGroup>)

/** 插件页签的一行: 插件空间, 平铺。 */
data class WsPlugin(val id: String, val title: String, val icon: String, val note: String)

/** 筛选: 全部原样; 我参与的只留已加入; 星标只留星标; 最近按 latest 倒序。固定行只在 全部 里 (私聊按项目算)。空的工作区不画。 */
fun wsVisible(tree: WsTree, filter: WsFilter): WsTree {
    fun keep(p: WsProject) = when (filter) {
        WsFilter.ALL, WsFilter.RECENT -> true
        WsFilter.MINE -> p.joined
        WsFilter.STARRED -> p.starred
    }
    val fixed = if (filter == WsFilter.ALL) tree.fixed else tree.fixed.filter { it.starable && keep(it) }
    val groups = tree.groups.map { g ->
        val ps = g.projects.filter(::keep)
        g.copy(projects = if (filter == WsFilter.RECENT) ps.sortedByDescending { it.latest } else ps)
    }.filter { it.projects.isNotEmpty() }
    return WsTree(if (filter == WsFilter.RECENT) fixed.sortedByDescending { it.latest } else fixed, groups)
}

/** 项目页签: 分段筛选 + 固定行 + 工作区分组 (标题可收起)。点行 = 进入项目, 长按 = 菜单。 */
@Composable
fun WorkspaceTree(
    tree: WsTree,
    filter: WsFilter,
    onFilter: (WsFilter) -> Unit,
    onPick: (String) -> Unit,
    onStar: (String) -> Unit,
    onLong: (String) -> Unit,
) {
    var closed by remember { mutableStateOf(emptySet<String>()) }
    LiuliSeg(WsFilter.entries, filter, { it.label }, onFilter, Modifier.padding(horizontal = PAD, vertical = 8.dp))
    val shown = wsVisible(tree, filter)
    if (shown.fixed.isEmpty() && shown.groups.isEmpty()) {
        KitQuiet(if (filter == WsFilter.STARRED) "还没有星标的项目, 点行尾的星收藏" else "没有符合的项目", Modifier.padding(horizontal = PAD, vertical = 12.dp))
    }
    Column {
        shown.fixed.forEach { p -> WsRow(p, { onPick(p.id) }, { onStar(p.id) }) { onLong(p.id) } }
        shown.groups.forEach { g ->
            val open = g.id !in closed
            LiuliHeading(g.name, open, { closed = if (open) closed + g.id else closed - g.id }, Modifier.padding(start = PAD, end = PAD, top = 8.dp))
            if (open) g.projects.forEach { p -> WsRow(p, { onPick(p.id) }, { onStar(p.id) }) { onLong(p.id) } }
        }
    }
}

/** 插件页签: 插件空间平铺, 点了推入它的页面或看板。 */
@Composable
fun PluginSpaces(items: List<WsPlugin>, onOpen: (String) -> Unit) {
    if (items.isEmpty()) KitQuiet("还没有插件空间", Modifier.padding(horizontal = PAD, vertical = 12.dp))
    Column(Modifier.padding(top = 4.dp)) {
        items.forEach { p ->
            WsLine(p.icon, p.title, p.note, false, { onOpen(p.id) }, null) {}
        }
    }
}

/** 项目行: 图标 | 名字 + 次行 | 等审批 | 可见性 | 当前 ✓ | 星标。当前的是选中态 (primaryContainer + 左 3x18 条 + card-shadow)。 */
@Composable
private fun WsRow(p: WsProject, onPick: () -> Unit, onStar: () -> Unit, onLong: () -> Unit) {
    WsLine(p.icon, p.name, p.note, p.current, onPick, onLong) { ink ->
        if (p.pending) SoftTag("等审批", Aioa.colors.warning)
        p.tag?.let { SoftTag(it, ink.copy(alpha = Label.SECONDARY)) }
        if (p.current) Icon("check", ink, 18.dp)
        if (p.starable) LiuliStar(p.starred, onStar) else Spacer(Modifier.width(8.dp))
    }
}

@Composable
private fun WsLine(
    icon: String,
    title: String,
    note: String,
    current: Boolean,
    onClick: () -> Unit,
    onLong: (() -> Unit)?,
    end: @Composable (androidx.compose.ui.graphics.Color) -> Unit,
) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(Liuli.radiusSm)
    val ink = if (current) c.onPrimaryContainer else c.text
    val selected = if (current) Modifier.liuliShadow(shape).clip(shape).background(c.primaryContainer).drawBehind {
        val h = BAR_H.toPx()
        drawRoundRect(c.onPrimaryContainer, Offset(0f, (size.height - h) / 2), Size(BAR_W.toPx(), h), CornerRadius(BAR_W.toPx()))
    } else Modifier.clip(shape)
    Row(
        Modifier.liuliRise().fillMaxWidth().padding(horizontal = ROW_MARGIN).then(selected).background(liuliStateTint(pressed, ms = LiuliMotion.FAST_MS))
            .pressState({ pressed = it }, onClick, onLong).height(AioaSize.row).padding(start = 14.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        GlassGlyph(icon, ink, LEAD)
        Column(Modifier.weight(1f).padding(start = 6.dp)) {
            Text(title, ink, ROW_SP, weight = if (current) FontWeight.SemiBold else FontWeight.Medium)
            if (note.isNotEmpty()) Text(note, ink.copy(alpha = Label.SECONDARY), META_SP)
        }
        end(ink)
    }
}
