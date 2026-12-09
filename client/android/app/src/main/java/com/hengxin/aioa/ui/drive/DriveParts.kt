package com.hengxin.aioa.ui.drive

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.PaddingValues
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.META_LEAD
import com.hengxin.aioa.kit.MetaChevron
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitInlineEdit
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.StateBody
import com.hengxin.aioa.kit.slab
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.chartPalette
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.kit.pressable
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val DATE = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault())
private val CELL_SHAPE = RoundedCornerShape(AioaShape.container)
private val THUMB_SHAPE = RoundedCornerShape(AioaShape.control)
// 列表与子页的内容边距: 左右与页边距 16 对齐, 底部留 24 (同 PageFrame)
internal val LIST_PAD = PaddingValues(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 4.dp, bottom = 24.dp)
// 一个目录不超过这么多项时整列放进一张分组卡片 (ListGroup); 更多时逐行懒加载, 不进卡片
internal const val GROUP_MAX = 300

internal fun timeText(ms: Long): String = if (ms > 0) DATE.format(Date(ms)) else ""

/** 一行的说明: 文件是 大小 · 时间, 文件夹只有时间; 搜索结果再加所在目录。 */
internal fun subOf(n: DriveNode): String = listOfNotNull(
    sizeText(n.size).takeIf { !n.dir },
    timeText(n.updatedAt).ifEmpty { null },
    DrivePaths.parent(n.path).takeIf { n.path.isNotEmpty() },
).joinToString(" · ")

/** 圆形图标按钮 (工具栏)。 */
@Composable
internal fun ToolIcon(icon: String, active: Boolean = false, onClick: () -> Unit) {
    val c = Aioa.colors
    Box(Modifier.size(40.dp).clip(CircleShape).pressable(onClick), contentAlignment = Alignment.Center) { Icon(icon, if (active) c.accent else c.textSecondary, 20.dp) }
}

/** 面包屑: 点哪一级回到哪一级, 当前级用正文色。 */
@Composable
internal fun Crumbs(path: String, rootLabel: String, modifier: Modifier = Modifier, go: (String) -> Unit) {
    val c = Aioa.colors
    Row(modifier.horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
        DrivePaths.crumbs(path, rootLabel).forEachIndexed { i, (label, full) ->
            if (i > 0) Icon("chevron-right", c.textSecondary, 14.dp)
            val here = full == path
            Text(label, if (here) c.text else c.textSecondary, 14, Modifier.clip(RoundedCornerShape(AioaShape.tag)).pressable { go(full) }.padding(horizontal = 4.dp, vertical = 6.dp),
                weight = if (here) FontWeight.SemiBold else FontWeight.Normal)
        }
    }
}

/** 列表视图的一行 (布局 v2 KitRow, 行间不画线; divider 只为兼容老调用方): 点打开, 长按或右边 "..." 出操作。 */
@Composable
internal fun NodeRow(n: DriveNode, @Suppress("UNUSED_PARAMETER") divider: Boolean, onOpen: () -> Unit, onMore: () -> Unit, rename: NodeRename? = null) {
    val c = Aioa.colors
    // 改名就地在这一行改 (#535 inline-edit), 不弹对话框
    if (rename != null) return KitInlineEdit(n.name, rename.save, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        editing = true, onEditingChange = { if (!it) rename.end() }, validate = DrivePaths::nameError, label = "名字")
    // 小图片自动出缩略图 (DriveThumbs: 内存 -> 本机缓存 -> 网络), 取到前是玻璃图标块
    KitRow(n.name, subOf(n), lead = { DriveThumb(n, Modifier.size(META_LEAD).clip(THUMB_SHAPE)) { GlassGlyph(iconOf(n), if (n.dir) chartPalette().primary else c.text) } }, end = {
        Box(Modifier.size(32.dp).clip(CircleShape).pointerTap(onMore), contentAlignment = Alignment.Center) { Icon("ellipsis", c.textSecondary, 18.dp) }
    }, onClick = onOpen, onLong = onMore)
}

/** 正在就地改名的那一项: 保存 (抛错留在输入框), 结束编辑。 */
internal class NodeRename(val save: suspend (String) -> Unit, val end: () -> Unit)

/** 网格视图的一格: 缩略图 (小图片) 或大图标 + 名字 + 大小, 长按或点 "..." 出操作。 */
@Composable
internal fun NodeCell(n: DriveNode, onOpen: () -> Unit, onMore: () -> Unit, rename: NodeRename? = null) {
    val c = Aioa.colors
    Column(
        Modifier.slab(CELL_SHAPE).pointerTap(onOpen).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(1.4f).clip(THUMB_SHAPE).background(c.surfaceAlt), contentAlignment = Alignment.Center) {
            DriveThumb(n, Modifier.fillMaxSize()) { Icon(iconOf(n), if (n.dir) chartPalette().primary else c.textSecondary, 30.dp) }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                if (rename != null) KitInlineEdit(n.name, rename.save, editing = true, onEditingChange = { if (!it) rename.end() }, validate = DrivePaths::nameError, sizeSp = 13)
                else Text(n.name, c.text, 13, weight = FontWeight.Medium)
                Text(if (n.dir) "文件夹" else sizeText(n.size), c.textSecondary, 11)
            }
            Box(Modifier.size(28.dp).clip(CircleShape).pointerTap(onMore), contentAlignment = Alignment.Center) { Icon("ellipsis", c.textSecondary, 16.dp) }
        }
    }
}

/** 网盘首页的一行传输摘要: 有正在传的才显示, 点开进传输页。 */
@Composable
internal fun TransferSummary(onOpen: () -> Unit) {
    val ups = DriveTransfers.items.count { !it.done && it.error == null }
    val dls = DriveDownloads.tasks.filter { it.state == DlState.RUNNING }
    if (ups == 0 && dls.isEmpty()) return
    val speed = dls.sumOf { it.speed } + DriveTransfers.items.filter { !it.done && it.error == null }.sumOf { it.speed }
    KitRowGroup {
        KitRow("正在传输 ${ups + dls.size} 项", "点开看详情", value = speedText(speed), lead = { GlassGlyph("download") }, end = { MetaChevron() }, onClick = onOpen)
    }
}

/** 子页的加载 / 空状态: 统一状态外壳, 与列表同一条左缘 (页边距 16 + 组内 16)。 */
@Composable
internal fun StatePad(state: CardState, empty: String, icon: String) {
    Box(Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN * 2, vertical = 12.dp)) { StateBody(state, empty, emptyIcon = icon) {} }
}

/** 页面里的一句提示 (只读目录, 空目录, 用量)。 */
@Composable
internal fun Note(icon: String, text: String, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(icon, c.textSecondary, 15.dp)
        Text(text, c.textSecondary, 12, maxLines = 3)
    }
}
