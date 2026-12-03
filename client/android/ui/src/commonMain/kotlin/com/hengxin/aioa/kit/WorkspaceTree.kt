// HX-UI: Tree。切换工作区弹层 (#255 §5.2, #256): 筛选 (全部 / 我参与的 / 星标 / 最近), 星标卡片横排, 工作区树 (展开到会话, 缩进引导线, 当前主色淡底 + ✓, 行尾星标)。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val PAD = 20.dp
private val CHIP_H = 32.dp
private val CARD_W = 128.dp
private val CARD_H = 72.dp
private val FOLDER_ROW = 44.dp
private val CONV_ROW = 40.dp
private val CONV_FACE = 24.dp
private val CHEVRON = 16.dp
private val INDENT = 28.dp
private val GUIDE = 1.dp
private const val ROW_SP = 15
private const val CONV_SP = 14
private const val META_SP = 12
private const val CURRENT_ALPHA = 0.16f
private const val GUIDE_ALPHA = 0.16f
private const val TURN = 90f

/** 筛选。 */
enum class WsFilter(val label: String) { ALL("全部"), MINE("我参与的"), STARRED("星标"), RECENT("最近") }

/** 工作区下的一个会话: key 给调用方打开, meta 是时间之类的短元信息。 */
data class WsConv(val key: String, val title: String, val meta: String)

/**
 * 一个工作区 (域); id 为空是 "全部会话"。mine: 里面有我发过最后一条消息的会话; latest: 最近一条的时间戳, 给 "最近" 排序。
 */
data class WsFolder(val id: String, val name: String, val convs: List<WsConv>, val count: Int, val starred: Boolean, val current: Boolean, val mine: Boolean, val latest: Long)

/** 筛选后的树根: 全部原样, 我参与的只留 mine, 星标只留星标, 最近按 latest 倒序。"全部会话" 只在 全部 里。 */
fun wsVisible(folders: List<WsFolder>, filter: WsFilter): List<WsFolder> = when (filter) {
    WsFilter.ALL -> folders
    WsFilter.MINE -> folders.filter { it.id.isNotEmpty() && it.mine }
    WsFilter.STARRED -> folders.filter { it.id.isNotEmpty() && it.starred }
    WsFilter.RECENT -> folders.filter { it.id.isNotEmpty() }.sortedByDescending { it.latest }
}

/** 弹层的整块内容 (不含标题): 筛选芯片, 星标卡片行, 树。 */
@Composable
fun WorkspaceTree(
    folders: List<WsFolder>,
    filter: WsFilter,
    onFilter: (WsFilter) -> Unit,
    expanded: Set<String>,
    onExpand: (String) -> Unit,
    onStar: (String) -> Unit,
    onPick: (String) -> Unit,
    onOpen: (String, WsConv) -> Unit,
    face: @Composable (WsConv, Dp) -> Unit,
) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = PAD, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        WsFilter.entries.forEach { f -> FilterChip(f.label, f == filter) { onFilter(f) } }
    }
    val stars = folders.filter { it.starred && it.id.isNotEmpty() }
    if (stars.isNotEmpty() && filter != WsFilter.STARRED) {
        SheetLabel("星标")
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = PAD), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            stars.forEach { StarCard(it, { onPick(it.id) }) { onStar(it.id) } }
        }
    }
    SheetLabel(if (filter == WsFilter.ALL) "全部工作区" else filter.label)
    Column(Modifier.padding(horizontal = 12.dp)) {
        wsVisible(folders, filter).forEach { f ->
            val open = f.id in expanded && f.convs.isNotEmpty()
            FolderRow(f, open, { onExpand(f.id) }, { onPick(f.id) }) { onStar(f.id) }
            AnimatedVisibility(open, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                Column { f.convs.forEach { conv -> ConvLeaf(conv, { face(conv, CONV_FACE) }) { onOpen(f.id, conv) } } }
            }
        }
    }
}

@Composable
private fun FilterChip(label: String, on: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    val shape = SquircleShape(CAPSULE)
    val skin = if (on) Modifier.clip(shape).background(c.accent) else Modifier.liuli(shape)
    Box(Modifier.height(CHIP_H).then(skin).pointerTap(onClick).padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
        Text(label, if (on) c.onAccent else c.text, CONV_SP, weight = if (on) FontWeight.SemiBold else FontWeight.Normal)
    }
}

@Composable
private fun StarCard(f: WsFolder, onPick: () -> Unit, onStar: () -> Unit) {
    val c = Aioa.colors
    Column(
        Modifier.size(CARD_W, CARD_H).liuli(SquircleShape(Liuli.radius)).pointerTap(onPick).padding(12.dp),
        verticalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(f.name, c.text, ROW_SP, Modifier.weight(1f), weight = FontWeight.SemiBold)
            Star(true, onStar)
        }
        Text("${f.count} 个会话", c.textSecondary, META_SP)
    }
}

// lucide star 的轮廓; 星标后整颗填第三色 (Icon 只画描边)
private const val STAR_PATH = "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"
private const val VIEWPORT = 24f

@Composable
private fun Star(on: Boolean, onClick: () -> Unit) {
    val c = Aioa.colors
    val path = remember { PathParser().parsePathString(STAR_PATH).toPath() }
    Box(Modifier.size(32.dp).pointerTap(onClick), contentAlignment = Alignment.Center) {
        if (on) Canvas(Modifier.size(18.dp)) { scale(size.width / VIEWPORT, size.height / VIEWPORT, pivot = Offset.Zero) { drawPath(path, c.tertiary) } }
        else Icon("star", c.textSecondary, 18.dp)
    }
}

@Composable
private fun FolderRow(f: WsFolder, open: Boolean, onExpand: () -> Unit, onPick: () -> Unit, onStar: () -> Unit) {
    val c = Aioa.colors
    val turn by animateFloatAsState(if (open) TURN else 0f, tween(AioaMotion.STATE_MS, easing = AioaMotion.standard), label = "tree")
    val shape = SquircleShape(Liuli.radiusSm)
    val bg = if (f.current) Modifier.clip(shape).background(c.accent.copy(alpha = CURRENT_ALPHA)) else Modifier
    Row(Modifier.fillMaxWidth().height(FOLDER_ROW).then(bg).pointerTap(onPick).padding(end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(INDENT).height(FOLDER_ROW).pointerTap(onExpand), contentAlignment = Alignment.Center) {
            if (f.convs.isNotEmpty()) Icon("chevron-right", c.textSecondary, CHEVRON, Modifier.rotate(turn))
        }
        Text(f.name, c.text, ROW_SP, Modifier.weight(1f), weight = if (f.current) FontWeight.SemiBold else FontWeight.Normal)
        Text("${f.count}", c.textSecondary, META_SP)
        Spacer(Modifier.width(4.dp))
        if (f.current) Icon("check", c.accent, 18.dp)
        if (f.id.isNotEmpty()) Star(f.starred, onStar)
    }
}

@Composable
private fun ConvLeaf(conv: WsConv, face: @Composable () -> Unit, onOpen: () -> Unit) {
    val c = Aioa.colors
    val line = c.text.copy(alpha = GUIDE_ALPHA)
    Row(
        Modifier.fillMaxWidth().height(CONV_ROW)
            .drawBehind { val x = (INDENT / 2).toPx(); drawLine(line, Offset(x, 0f), Offset(x, size.height), GUIDE.toPx()) }
            .pointerTap(onOpen).padding(start = INDENT, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        face()
        Text(conv.title, c.text, CONV_SP, Modifier.weight(1f))
        if (conv.meta.isNotEmpty()) Text(conv.meta, c.textSecondary, META_SP)
    }
}
