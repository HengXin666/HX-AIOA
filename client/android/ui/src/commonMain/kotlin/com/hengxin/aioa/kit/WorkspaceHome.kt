// HX-UI: 无直接对应件。v9 工作区首页 (#255 §5.1, #256) 与岛弹层里的件: 顶栏 (项目名 | 头像), 搜索框, 进行中折叠条, 弹层头, 新建菜单。
// 尺寸照仓库 (顶栏 56 / 标题 22, 搜索框 = Field 与搜索井 48 / 图标 18 / 字 15, 进度 4, 行 56); 材质与状态照琉璃 (dsh style-guide 6.4 输入框, pin-groups 折叠, motion.css 错落)。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

private val HEAD_H = 56.dp
private val AVATAR = 40.dp
private val LEAD_GAP = 10.dp

/** 顶栏项目名左边的项目图标尺寸 (#411)。 */
val TOP_FACE = 32.dp
private val SEARCH_ICON = 18.dp
private val FOLD_ROW = 48.dp
private val BAR_H = 4.dp
internal val SHEET_PAD = 20.dp
private const val DAY_SP = 22
private const val ROW_SP = 15
private const val META_SP = 12
private const val TRACK_ALPHA = 0.12f

/**
 * 首页顶栏: 左边写当前项目名 (overline 是它上方的小字, 如所在工作区), 右边圆形头像 (点进我)。
 * 头像只收账号头像图 photo; 没有时画中性人形 (#462), 不收别的内容, 免得又塞回首字或图标占位。lead 是项目名左边的项目图标 (#411, 私聊不给)。
 * 换项目时项目名与上方小字 crossfade (motion.md 1.3), 有无 overline / lead 的高度变化走 smooth。
 */
@Composable
fun HomeTopBar(title: String, onAvatar: () -> Unit, photo: ImageBitmap?, name: String, modifier: Modifier = Modifier, overline: String? = null, lead: (@Composable () -> Unit)? = null) {
    Row(modifier.fillMaxWidth().height(HEAD_H).padding(horizontal = PAGE_MARGIN), verticalAlignment = Alignment.CenterVertically) {
        if (lead != null) {
            lead()
            Spacer(Modifier.width(LEAD_GAP))
        }
        AnimatedContent(
            overline to title,
            Modifier.weight(1f),
            transitionSpec = { hxCrossfade() using SizeTransform(clip = false) { _, _ -> HxMotion.smooth() } },
            label = "home-title",
        ) { (over, name) ->
            Column(Modifier.fillMaxWidth()) {
                if (over != null) Text(over, Aioa.colors.textSecondary, META_SP)
                Text(name, Aioa.colors.text, DAY_SP, weight = FontWeight.SemiBold)
            }
        }
        Box(Modifier.testTag(HOME_AVATAR_TAG).size(AVATAR).clip(CircleShape).iconButton("我", onAvatar, keepChildren = true).liuliPress(onAvatar)) {
            if (photo != null) Image(photo, name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else FaceGlyph(AVATAR)
        }
    }
}

/** 顶栏头像的测试标记。 */
const val HOME_AVATAR_TAG = "home-avatar"

/**
 * 搜索框 (点开搜索): 高 48, 圆角 = 控件 10 (Field / 搜索井), 图标 18 + 提示 15; 面照 dsh 输入框 (标准琉璃 + 1px 玻璃边),
 * 按下时是它的聚焦态: 边换主色 70%, 外面一圈 3px 主色 12% (140ms), 同时整块微缩 0.98 (press 弹簧)。
 */
@Composable
fun SearchCapsule(hint: String, onClick: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val ring = liuliStateTint(pressed, FOCUS_RING, LiuliMotion.FAST_MS)
    val shape = RoundedCornerShape(AioaShape.control)
    Row(
        modifier.fillMaxWidth().height(AioaSize.field).hxPressed(pressed, HxMotion.CARD_SCALE).dropShadow(shape, Shadow(0.dp, ring, spread = RING_W))
            .liuli(shape, LiuliWeight.Standard, backdrop).pressState({ pressed = it }, onClick).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon("search", c.textSecondary, SEARCH_ICON)
        Text(hint, c.textSecondary, ROW_SP)
    }
}

// 按下光圈 3px brand 12% (dsh 6.4); 不描边 (琉璃无描边)
private const val FOCUS_RING = 0.12f
private val RING_W = 3.dp

/** 进行中的一条: 头像 (品牌或中性人形), 标题, 右侧元信息, 进度 (0..1, 没有为 null)。 */
data class ActivityItem(val id: String, val title: String, val meta: String, val progress: Float? = null, val onClick: () -> Unit = {}, val face: @Composable (androidx.compose.ui.unit.Dp) -> Unit)

/**
 * 进行中折叠条: 一块标准琉璃 (圆角 14, card-shadow); 收起时一行 ("N 件进行中" + 箭头, 有进度数据才画合计进度条), 点了向下展开 (高度 smooth + fadeIn, motion.md 2 卡片展开), 再点收起。
 * 默认收起; 没有条目时整块不画。
 */
@Composable
fun ActivityFold(items: List<ActivityItem>, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier, backdrop: HazeState? = LocalBackdrop.current) {
    if (items.isEmpty()) return
    val c = Aioa.colors
    val known = items.mapNotNull { it.progress }
    val total = known.average().toFloat()
    val turn = liuliTurn(open)
    val shape = RoundedCornerShape(Liuli.radius)
    Column(modifier.fillMaxWidth().liuliShadow(shape).liuli(shape, LiuliWeight.Standard, backdrop)) {
        Column(Modifier.fillMaxWidth().height(FOLD_ROW).pressState({}, onToggle).padding(horizontal = 16.dp), verticalArrangement = Arrangement.Center) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${items.size} 件进行中", c.text, META_SP + 1, Modifier.weight(1f), weight = FontWeight.SemiBold)
                Icon("chevron-down", c.textSecondary, 14.dp, Modifier.rotate(turn))
            }
            if (known.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                Bar(total)
            }
        }
        AnimatedVisibility(open, enter = hxExpandIn(), exit = hxShrinkOut()) {
            Column(Modifier.padding(bottom = 4.dp)) { items.forEachIndexed { i, it -> ActivityLine(it, Modifier.liuliCascade(i)) } }
        }
    }
}

@Composable
private fun Bar(p: Float) {
    val c = Aioa.colors
    // 进度变化走 smooth (motion.md 2 进度条); 首次直接是当前值
    val v by androidx.compose.animation.core.animateFloatAsState(p.coerceIn(0f, 1f), hxSpec(HxMotion.smooth(0.001f)), label = "bar")
    Box(Modifier.fillMaxWidth().height(BAR_H).clip(CircleShape).background(c.text.copy(alpha = TRACK_ALPHA))) {
        Box(Modifier.fillMaxWidth(v).height(BAR_H).clip(CircleShape).background(c.accent))
    }
}

@Composable
private fun ActivityLine(item: ActivityItem, modifier: Modifier) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().padding(horizontal = 6.dp).hxPressed(pressed, HxMotion.CARD_SCALE).clip(RoundedCornerShape(Liuli.radiusRow)).background(liuliStateTint(pressed))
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
    Text(text, Aioa.colors.text.copy(alpha = Label.TERTIARY + Label.QUATERNARY), META_SP, modifier.padding(horizontal = SHEET_PAD, vertical = 4.dp), weight = FontWeight.Medium)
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
