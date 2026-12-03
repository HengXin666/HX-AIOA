// HX-UI: 无直接对应件。v9 工作区首页 (#255 §5.1, #256 第二轮) 与岛弹层里的件: 顶栏 (最新消息的相对日期 | 头像), 细搜索胶囊, 进行中折叠条, 弹层头, 新建的动作格。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

private val HEAD_H = 56.dp
private val AVATAR = 40.dp
private val CAPSULE_H = 36.dp
private val FOLD_ROW = 40.dp
private val ITEM_ROW = 52.dp
private val ITEM_FACE = 28.dp
private val BAR_H = 2.dp
private val TILE_H = 56.dp
private val SHEET_PAD = 20.dp
private const val DAY_SP = 22
private const val SUB_SP = 13
private const val ROW_SP = 15
private const val META_SP = 12
private const val TRACK_ALPHA = 0.12f
private const val TURN = 180f

/** 首页顶栏: 左边只写最新一条消息的相对日期 (今天 / 昨天 / 本周 / 10/26), 右边圆形头像 (点进我)。 */
@Composable
fun HomeTopBar(day: String, onAvatar: () -> Unit, modifier: Modifier = Modifier, avatar: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth().height(HEAD_H).padding(horizontal = PAGE_MARGIN), verticalAlignment = Alignment.CenterVertically) {
        Text(day, Aioa.colors.text, DAY_SP, Modifier.weight(1f), weight = FontWeight.SemiBold)
        Box(Modifier.size(AVATAR).clip(CircleShape).pressable(onAvatar)) { avatar() }
    }
}

/** 顶栏头像的尺寸, 给调用方画图或首字。 */
val HOME_AVATAR = AVATAR

/** 细搜索胶囊 36: 标准琉璃药丸, 点开搜索; 右侧不放别的。 */
@Composable
fun SearchCapsule(hint: String, onClick: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    val c = Aioa.colors
    Row(
        modifier.fillMaxWidth().height(CAPSULE_H).liuli(SquircleShape(CAPSULE), LiuliWeight.Standard, backdrop).pointerTap(onClick).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon("search", c.textSecondary, 16.dp)
        Text(hint, c.textSecondary, 14)
    }
}

/** 进行中的一条: 头像 (品牌或吉祥物), 标题, 右侧元信息, 进度 (0..1, 没有为 null)。 */
data class ActivityItem(val id: String, val title: String, val meta: String, val progress: Float? = null, val onClick: () -> Unit = {}, val face: @Composable (androidx.compose.ui.unit.Dp) -> Unit)

/**
 * 进行中折叠条: 收起时一条细线 (合计进度条 + "N 件进行中" + 箭头), 点了向下展开成完整列表, 再点收起。
 * 默认收起; 没有条目时整块不画, 不占位。
 */
@Composable
fun ActivityFold(items: List<ActivityItem>, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    if (items.isEmpty()) return
    val c = Aioa.colors
    val known = items.mapNotNull { it.progress }
    val total = if (known.isEmpty()) 0f else known.average().toFloat()
    val turn by animateFloatAsState(if (open) TURN else 0f, tween(AioaMotion.STATE_MS, easing = AioaMotion.standard), label = "fold")
    Column(modifier.fillMaxWidth().liuli(SquircleShape(Liuli.radius), LiuliWeight.Standard, backdrop)) {
        Column(Modifier.fillMaxWidth().height(FOLD_ROW).pointerTap(onToggle).padding(horizontal = 14.dp), verticalArrangement = Arrangement.Center) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${items.size} 件进行中", c.text, SUB_SP, Modifier.weight(1f), weight = FontWeight.Medium)
                Icon("chevron-down", c.textSecondary, 16.dp, Modifier.rotate(turn))
            }
            Spacer(Modifier.height(6.dp))
            ProgressLine(total)
        }
        AnimatedVisibility(open, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Column(Modifier.padding(bottom = 4.dp)) { items.forEach { ActivityLine(it) } }
        }
    }
}

@Composable
private fun ProgressLine(p: Float) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().height(BAR_H).clip(CircleShape).background(c.text.copy(alpha = TRACK_ALPHA))) {
        Box(Modifier.fillMaxWidth(p.coerceIn(0f, 1f)).height(BAR_H).clip(CircleShape).background(c.accent))
    }
}

@Composable
private fun ActivityLine(item: ActivityItem) {
    val c = Aioa.colors
    Row(
        Modifier.fillMaxWidth().heightIn(min = ITEM_ROW).pointerTap(item.onClick).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item.face(ITEM_FACE)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(item.title, c.text, ROW_SP, Modifier.weight(1f))
                if (item.meta.isNotEmpty()) Text(item.meta, c.textSecondary, META_SP)
            }
            item.progress?.let { ProgressLine(it) }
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

/** 弹层里的分组小标题: 13 号次要色。 */
@Composable
fun SheetLabel(text: String, modifier: Modifier = Modifier) {
    Text(text, Aioa.colors.textSecondary, SUB_SP, modifier.padding(horizontal = SHEET_PAD, vertical = 8.dp), weight = FontWeight.Medium)
}

/** 新建弹层的一个入口: id 给调用方分派, 图标与名字显示在格子里。 */
data class QuickAction(val id: String, val icon: String, val label: String)

/** 新建的入口格: 每行 columns 个标准琉璃小卡 (图标主色 + 名字), 最后一行不足时留空。 */
@Composable
fun QuickGrid(actions: List<QuickAction>, onPick: (QuickAction) -> Unit, modifier: Modifier = Modifier, columns: Int = 2) {
    val c = Aioa.colors
    Column(modifier.fillMaxWidth().padding(horizontal = SHEET_PAD), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        actions.chunked(columns).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { a ->
                    Row(
                        Modifier.weight(1f).height(TILE_H).pressable { onPick(a) }.liuli(SquircleShape(Liuli.radius)).padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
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

/** 顶栏头像没有图时的首字圆。 */
@Composable
fun LetterFace(text: String) {
    Box(Modifier.fillMaxSize().liuli(CircleShape), contentAlignment = Alignment.Center) { Text(text.take(1).uppercase(), Aioa.colors.text, ROW_SP, weight = FontWeight.Medium) }
}
