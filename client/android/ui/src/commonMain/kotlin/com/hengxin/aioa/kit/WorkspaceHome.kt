// HX-UI: 无直接对应件。v9 工作区首页 (#255 §5.1, #256) 与岛弹层里的件: 顶栏 (最新消息的相对日期 | 头像), 搜索框, 进行中折叠条, 弹层头, 新建菜单。
// 尺寸照仓库 (顶栏 56 / 标题 22, 搜索框 = Field 与搜索井 48 / 图标 18 / 字 15, 进度 4, 行 56); 材质与状态照琉璃 (dsh style-guide 6.4 输入框, pin-groups 折叠, motion.css 错落)。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

private val HEAD_H = 56.dp
private val AVATAR = 40.dp
private val SEARCH_ICON = 18.dp
private val FOLD_ROW = 48.dp
private val BAR_H = 4.dp
private val SHEET_PAD = 20.dp
private const val DAY_SP = 22
private const val ROW_SP = 15
private const val META_SP = 12
private const val TRACK_ALPHA = 0.12f

/** 首页顶栏: 左边只写最新一条消息的相对日期 (今天 / 昨天 / 本周 / 10/26), 右边圆形头像 (点进我)。 */
@Composable
fun HomeTopBar(day: String, onAvatar: () -> Unit, modifier: Modifier = Modifier, avatar: @Composable () -> Unit) {
    WithLiuli(LiuliRecipes.row, RectangleShape) { skin, _ ->
        Row(modifier.fillMaxWidth().height(HEAD_H).then(skin).padding(horizontal = PAGE_MARGIN), verticalAlignment = Alignment.CenterVertically) {
            Text(day, Aioa.colors.text, DAY_SP, Modifier.weight(1f), weight = FontWeight.SemiBold)
            Box(Modifier.size(AVATAR).clip(CircleShape).liuliPress(onAvatar)) { avatar() }
        }
    }
}

/** 顶栏头像的尺寸, 给调用方画图或首字。 */
val HOME_AVATAR = AVATAR

/** 会话列表的承载层 ([LiuliPane]): 左右留白 8 (layout.css 22 --ll-dock-gap), 圆角 14, 底部触底去圆角 (dsh style-guide 6.2.1 第 1 条)。 */
val HOME_PANE_GAP = 8.dp
val HOME_PANE_SHAPE = RoundedCornerShape(topStart = Liuli.radius, topEnd = Liuli.radius)

/**
 * 搜索框 (点开搜索): 高 48, 圆角 = 控件 10 (Field / 搜索井), 图标 18 + 提示 15; 面照 dsh 输入框 (标准琉璃 + 1px 玻璃边),
 * 按下时是它的聚焦态: 边换主色 70%, 外面一圈 3px 主色 12% (140ms)。
 */
@Composable
fun SearchCapsule(hint: String, onClick: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    var pressed by remember { mutableStateOf(false) }
    val ring = liuliStateTint(pressed, FOCUS_RING, LiuliMotion.FAST_MS)
    val focus = liuliStateTint(pressed, FOCUS_EDGE, LiuliMotion.FAST_MS)
    val shape = RoundedCornerShape(AioaShape.control)
    CompositionLocalProvider(LocalBackdrop provides backdrop) {
        WithLiuli(LiuliRecipes.field, shape) { skin, engine ->
            val c = Aioa.colors
            Row(
                modifier.fillMaxWidth().height(AioaSize.field).dropShadow(shape, Shadow(0.dp, ring, spread = RING_W))
                    .then(if (engine) skin else Modifier.clip(shape).background(c.surface)).border(1.dp, focus, shape)
                    .pressState({ pressed = it }, onClick).padding(horizontal = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon("search", c.textSecondary, SEARCH_ICON)
                Text(hint, c.textSecondary, ROW_SP)
            }
        }
    }
}

// dsh 6.4 聚焦: 边 brand 70%, 光圈 3px brand 12%
private const val FOCUS_RING = 0.12f
private const val FOCUS_EDGE = 0.7f
private val RING_W = 3.dp

/** 进行中的一条: 头像 (品牌或吉祥物), 标题, 右侧元信息, 进度 (0..1, 没有为 null)。 */
data class ActivityItem(val id: String, val title: String, val meta: String, val progress: Float? = null, val onClick: () -> Unit = {}, val face: @Composable (androidx.compose.ui.unit.Dp) -> Unit)

/**
 * 进行中折叠条: 一块标准琉璃 (圆角 14, card-shadow); 收起时一行 (合计进度 + "N 件进行中" + 箭头), 点了向下展开 (pin-groups.js 180ms 高度 + 透明度), 再点收起。
 * 默认收起; 没有条目时整块不画。
 */
@Composable
fun ActivityFold(items: List<ActivityItem>, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    if (items.isEmpty()) return
    val known = items.mapNotNull { it.progress }
    val total = if (known.isEmpty()) 0f else known.average().toFloat()
    val turn = liuliTurn(open)
    val shape = RoundedCornerShape(Liuli.radius)
    CompositionLocalProvider(LocalBackdrop provides backdrop) { WithLiuli(LiuliRecipes.pane, shape) { skin, engine ->
    val c = Aioa.colors
    Column(modifier.fillMaxWidth().then(if (engine) skin else Modifier.clip(shape).background(c.surface))) {
        Column(Modifier.fillMaxWidth().height(FOLD_ROW).pressState({}, onToggle).padding(horizontal = 16.dp), verticalArrangement = Arrangement.Center) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${items.size} 件进行中", c.text, META_SP + 1, Modifier.weight(1f), weight = FontWeight.SemiBold)
                Icon("chevron-down", c.textSecondary, 14.dp, Modifier.rotate(turn))
            }
            Spacer(Modifier.height(6.dp))
            Bar(total)
        }
        AnimatedVisibility(open, enter = expandVertically(liuliToggle()) + fadeIn(liuliToggle()), exit = shrinkVertically(liuliToggle()) + fadeOut(liuliToggle())) {
            Column(Modifier.padding(bottom = 4.dp)) { items.forEachIndexed { i, it -> ActivityLine(it, Modifier.liuliCascade(i)) } }
        }
    }
    } }
}

@Composable
private fun Bar(p: Float) {
    val c = Aioa.colors
    Box(Modifier.fillMaxWidth().height(BAR_H).clip(CircleShape).background(c.text.copy(alpha = TRACK_ALPHA))) {
        Box(Modifier.fillMaxWidth(p.coerceIn(0f, 1f)).height(BAR_H).clip(CircleShape).background(c.accent))
    }
}

@Composable
private fun ActivityLine(item: ActivityItem, modifier: Modifier) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().padding(horizontal = 6.dp).clip(RoundedCornerShape(Liuli.radiusRow)).background(liuliStateTint(pressed, color = liuliHoverInk()))
            .pressState({ pressed = it }, item.onClick).heightIn(min = AioaSize.row).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item.face(META_LEAD)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(item.title, c.text, ROW_SP, Modifier.weight(1f))
                if (item.meta.isNotEmpty()) Text(item.meta, c.textSecondary, META_SP)
            }
            item.progress?.let { Bar(it) }
        }
    }
}

/** 岛弹层的头: 标题 22 + 右侧可选的一个动作。 */
@Composable
fun SheetHeader(title: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    Row(modifier.fillMaxWidth().heightIn(min = AioaSize.touch).padding(horizontal = SHEET_PAD), verticalAlignment = Alignment.CenterVertically) {
        Text(title, Aioa.colors.text, AppleType.TITLE2, Modifier.weight(1f), weight = FontWeight.SemiBold)
        action?.invoke()
    }
}

/** 弹层里的分组小标题 (dsh style-guide 6.5: 12 号, 第三级字色, padding 4 8)。 */
@Composable
fun SheetLabel(text: String, modifier: Modifier = Modifier) {
    Text(text, Aioa.colors.textTertiary, META_SP, modifier.padding(horizontal = SHEET_PAD, vertical = 4.dp), weight = FontWeight.Medium)
}

/** 新建弹层的一个入口: id 给调用方分派, 图标与名字。 */
data class QuickAction(val id: String, val icon: String, val label: String)

/** 新建菜单: 一列琉璃菜单项 (layout.css .q-context-menu-item), 打开时逐项错落弹出 (motion.css liuli-tool-in)。 */
@Composable
fun QuickMenu(actions: List<QuickAction>, onPick: (QuickAction) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(horizontal = 14.dp)) {
        actions.forEachIndexed { i, a -> LiuliMenuItem(a.icon, a.label, { onPick(a) }, Modifier.liuliToolIn(i)) }
    }
}

/** 顶栏头像没有图时的首字圆。 */
@Composable
fun LetterFace(text: String) {
    WithLiuli(LiuliRecipes.card, CircleShape) { skin, engine ->
        Box(Modifier.fillMaxSize().then(if (engine) skin else Modifier.clip(CircleShape).background(Aioa.colors.surfaceAlt)), contentAlignment = Alignment.Center) {
            Text(text.take(1).uppercase(), Aioa.colors.text, ROW_SP, weight = FontWeight.Medium)
        }
    }
}
