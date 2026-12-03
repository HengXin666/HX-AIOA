// HX-UI: 无直接对应件。v9 工作区首页 (#255 §5.1) 与岛弹层里的件: 顶栏 (工作区名 + 副标题 | 头像), 搜索胶囊, 活动条, 工作区行, 快速开始的动作格。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

private val HEAD_H = 64.dp
private val AVATAR = 40.dp
private val ONLINE_DOT = 10.dp
private val CAPSULE_H = 44.dp
private val STRIP_ROW = 52.dp
private val TILE_H = 56.dp
private val WS_ROW = 52.dp
private val SHEET_PAD = 20.dp
private const val SUB_SP = 13
private const val ROW_SP = 15
private const val META_SP = 12
private const val STRIP_MAX = 2
private const val CURRENT_ALPHA = 0.16f
private const val TRACK_ALPHA = 0.12f

/** 首页顶栏 64: 左边工作区名 + ⌄ (点开切换) 与副标题 (状态, 滚动时是时间), 右边头像 + 在线点 (点进我)。 */
@Composable
fun WorkspaceHeader(
    title: String,
    subtitle: String,
    avatar: String,
    online: Boolean,
    onTitle: () -> Unit,
    onAvatar: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = Aioa.colors
    Row(modifier.fillMaxWidth().height(HEAD_H).padding(horizontal = PAGE_MARGIN), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).pointerTap(onTitle), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(title, c.text, AppleType.TITLE2, Modifier.weight(1f, fill = false), weight = FontWeight.SemiBold)
                Icon("chevron-down", c.textSecondary, 18.dp)
            }
            Text(subtitle, c.textSecondary, SUB_SP)
        }
        Box(Modifier.size(AVATAR).pressable(onAvatar)) {
            Box(Modifier.fillMaxSize().liuli(CircleShape), contentAlignment = Alignment.Center) {
                Text(avatar.take(1).uppercase(), c.text, ROW_SP, weight = FontWeight.Medium)
            }
            val dot = if (online) c.success else c.warning
            Box(Modifier.align(Alignment.BottomEnd).size(ONLINE_DOT).clip(CircleShape).background(dot).border(2.dp, c.background, CircleShape))
        }
    }
}

/** 搜索胶囊 44: 标准琉璃药丸, 点开搜索; trailing 放过滤之类的小钮。 */
@Composable
fun SearchCapsule(hint: String, onClick: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current, trailing: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Row(
        modifier.fillMaxWidth().height(CAPSULE_H).liuli(SquircleShape(CAPSULE), LiuliWeight.Standard, backdrop).padding(start = 14.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.weight(1f).fillMaxSize().pointerTap(onClick), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon("search", c.textSecondary, 18.dp)
            Text(hint, c.textSecondary, ROW_SP)
        }
        trailing?.invoke()
    }
}

/** 活动条的一条: Agent 在跑 (progress 0..1) 或需要我的事 (progress 为 null)。 */
data class ActivityItem(val id: String, val icon: String, val title: String, val meta: String, val progress: Float? = null, val onClick: () -> Unit = {})

/** 活动条: 一块标准琉璃卡, 最多 2 条, 其余收成 "还有 N 件 ›"; 没有条目时整块不画, 不占位。 */
@Composable
fun ActivityStrip(items: List<ActivityItem>, onMore: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    if (items.isEmpty()) return
    val c = Aioa.colors
    Column(modifier.fillMaxWidth().liuli(SquircleShape(AioaShape.container), LiuliWeight.Standard, backdrop).padding(vertical = 4.dp)) {
        items.take(STRIP_MAX).forEach { ActivityLine(it) }
        val more = items.size - STRIP_MAX
        if (more > 0) Text("还有 $more 件 ›", c.textSecondary, META_SP, Modifier.fillMaxWidth().pointerTap(onMore).padding(horizontal = PAGE_MARGIN, vertical = 8.dp))
    }
}

@Composable
private fun ActivityLine(item: ActivityItem) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = STRIP_ROW).pointerTap(item.onClick).padding(horizontal = PAGE_MARGIN),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(item.icon, c.accent, 20.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(item.title, c.text, ROW_SP, Modifier.weight(1f))
                if (item.meta.isNotEmpty()) Text(item.meta, c.textSecondary, META_SP)
            }
            item.progress?.let { p ->
                Box(Modifier.fillMaxWidth().height(3.dp).clip(CircleShape).background(c.text.copy(alpha = TRACK_ALPHA))) {
                    Box(Modifier.fillMaxWidth(p.coerceIn(0f, 1f)).height(3.dp).clip(CircleShape).background(c.accent))
                }
            }
        }
    }
}

/** 岛弹层的头: 大标题 22 + 右侧可选的一个动作。 */
@Composable
fun SheetHeader(title: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    Row(modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = SHEET_PAD), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Aioa.colors.text, AppleType.TITLE2, Modifier.weight(1f), weight = FontWeight.SemiBold)
        action?.invoke()
    }
}

/** 弹层里的分组小标题: 13 号第三色 (#255 §5.4 "或者", "最近用过")。 */
@Composable
fun SheetLabel(text: String, modifier: Modifier = Modifier) {
    Text(text, Aioa.colors.tertiary, SUB_SP, modifier.padding(horizontal = SHEET_PAD, vertical = 8.dp), weight = FontWeight.Medium)
}

/** 工作区一行 52: 图标 + 名字 + 元信息; 当前工作区主色淡底 + ✓。 */
@Composable
fun WorkspaceRow(name: String, meta: String, current: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, icon: String = "folder") {
    val c = Aioa.colors
    val shape = SquircleShape(AioaShape.control)
    val bg = if (current) Modifier.clip(shape).background(c.accent.copy(alpha = CURRENT_ALPHA)) else Modifier.clip(shape)
    Row(
        modifier.fillMaxWidth().padding(horizontal = 12.dp).heightIn(min = WS_ROW).then(bg).pointerTap(onClick).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(icon, if (current) c.accent else c.textSecondary, 20.dp)
        Text(name, c.text, ROW_SP, Modifier.weight(1f), weight = if (current) FontWeight.SemiBold else FontWeight.Normal)
        if (meta.isNotEmpty()) Text(meta, c.textSecondary, META_SP)
        if (current) Icon("check", c.accent, 18.dp)
    }
}

/** 快速开始的一个动作: id 给调用方分派, 图标与名字显示在格子里。 */
data class QuickAction(val id: String, val icon: String, val label: String)

/** 快速开始的动作格: 每行 columns 个标准琉璃小卡 (图标主色 + 名字), 最后一行不足时留空。 */
@Composable
fun QuickGrid(actions: List<QuickAction>, onPick: (QuickAction) -> Unit, modifier: Modifier = Modifier, columns: Int = 3) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth().padding(horizontal = SHEET_PAD), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        actions.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { a ->
                    Row(
                        Modifier.weight(1f).height(TILE_H).pressable { onPick(a) }.liuli(SquircleShape(AioaShape.container)).padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(a.icon, c.accent, 20.dp)
                        Text(a.label, c.text, ROW_SP)
                    }
                }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}
