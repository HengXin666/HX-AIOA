// HX-UI: SegmentedControl / DropdownMenuItem / Badge / Collapsible 的琉璃画法。排法照 qqnt-liuli-theme (panel.css .liuli-seg, layout.css .q-context-menu-item, details.css .q-badge-num, pin-groups.css 标题), 尺寸照仓库规范 (Controls.kt Chip 32 / 13, Spec.kt 触控 48, HomeShell.kt CountChip 18 / 11)。
package com.hengxin.aioa.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private val SEG_PAD = 3.dp
private val SEG_GAP = 2.dp
private val SEG_RADIUS = 12.dp
private val SEG_ITEM_RADIUS = 9.dp
private val SEG_ITEM_H = 32.dp
private val SEG_ITEM_PAD = 12.dp
private const val SEG_SP = 13
private val SEG_TRACK = LiuliRecipes.track.alpha
private val MENU_H = 48.dp
private val MENU_ICON = 18.dp
private const val MENU_SP = 15
private val BADGE_H = 18.dp
private const val BADGE_SP = 11
private const val BADGE_MAX = 99
// lists.css §3 免打扰胶囊 onGlass 16%
private val MUTED_BADGE = LiuliRecipe(LiuliTint.Ink, 0.16f)
private val HEAD_H = 28.dp
private const val HEAD_SP = 12
private val HEAD_CHEVRON = 14.dp
private val STAR_BOX = 40.dp
private val STAR_ICON = 18.dp
private const val VIEWPORT = 24f
// lucide star 的轮廓; 星标后整颗填第三色 (Icon 只画描边)
private const val STAR_PATH = "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"

/** 行按下的底色: 暗色是白 (liuli.css 50 --ll-tint-rgb 255,255,255), 亮色是玻璃字色。 */
@Composable
fun liuliHoverInk(): Color = if (Aioa.tokens.dark) Color.White else Aioa.colors.text

/** 按下时的状态底 (motion.css §5: 底色 160ms ease 淡入); 返回当前底色。color 缺省是主色 (菜单项 brand 14%)。 */
@Composable
fun liuliStateTint(pressed: Boolean, alpha: Float = Liuli.HOVER_ALPHA, ms: Int = LiuliMotion.ROW_MS, color: Color = Aioa.colors.accent): Color {
    val c = color
    val k by animateColorAsState(if (pressed) c.copy(alpha = alpha) else c.copy(alpha = 0f), liuliSpec(tween(ms, easing = LiuliMotion.cssEase)), label = "state")
    return k
}

/** 记录按下与否的点按; 列表行与菜单项用 (不回弹, 只换底色)。 */
fun Modifier.pressState(onPress: (Boolean) -> Unit, onClick: () -> Unit, onLong: (() -> Unit)? = null): Modifier = pointerInput(onClick, onLong) {
    detectTapGestures(
        onPress = { onPress(true); tryAwaitRelease(); onPress(false) },
        onTap = { onClick() },
        onLongPress = onLong?.let { l -> { _: Offset -> l() } },
    )
}

/** 分段按钮 (panel.css .liuli-seg): 底板 onGlass 8%, 选中项 primaryContainer + onPrimaryContainer, 切换 140ms; 字色都按身后算。 */
@Composable
fun <T> LiuliSeg(items: List<T>, selected: T, label: (T) -> String, onPick: (T) -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(SEG_RADIUS)
    WithLiuli(LiuliRecipes.track, shape) { skin, engine ->
        val c = Aioa.colors
        Row(
            modifier.then(if (engine) skin else Modifier.clip(shape).background(c.text.copy(alpha = SEG_TRACK))).padding(SEG_PAD),
            horizontalArrangement = Arrangement.spacedBy(SEG_GAP),
        ) { items.forEach { item -> SegItem(label(item), item == selected) { onPick(item) } } }
    }
}

@Composable
private fun SegItem(text: String, on: Boolean, onPick: () -> Unit) {
    val shape = RoundedCornerShape(SEG_ITEM_RADIUS)
    WithLiuli(if (on) LiuliRecipes.selected else LiuliRecipes.row, shape) { skin, engine ->
        val c = Aioa.colors
        val spec = liuliSpec(tween<Color>(LiuliMotion.FAST_MS, easing = LiuliMotion.cssEase))
        val fg by animateColorAsState(if (engine) c.text else if (on) c.onPrimaryContainer else c.textSecondary, spec, label = "segText")
        val bg = if (engine) Modifier else Modifier.clip(shape).background(if (on) c.primaryContainer else Color.Transparent)
        Box(
            Modifier.height(SEG_ITEM_H).then(skin).then(bg).liuliPress(onPick).padding(horizontal = SEG_ITEM_PAD),
            contentAlignment = Alignment.Center,
        ) { Text(text, fg, SEG_SP, weight = if (on) FontWeight.Medium else FontWeight.Normal) }
    }
}

/** 菜单项 (layout.css .q-context-menu-item): 圆角 8, 图标 + 名字, 按下铺 brand 14%。 */
@Composable
fun LiuliMenuItem(icon: String, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    var pressed by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(Liuli.radiusItem)
    WithLiuli(LiuliRecipes.row, shape) { skin, _ ->
        val c = Aioa.colors
        val tint = liuliStateTint(pressed, Liuli.MENU_HOVER_ALPHA, LiuliMotion.ROW_MS)
        Row(
            modifier.fillMaxWidth().height(MENU_H).then(skin).clip(shape).background(tint)
                .pressState({ pressed = it }, onClick).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(icon, c.text, MENU_ICON)
            Text(label, c.text, MENU_SP)
        }
    }
}

/** 未读数 (details.css .q-badge-num): 主色底 + 主色上的字, 字重 500; 免打扰灰胶囊 (lists.css §3)。字色按 index.js 的对比度规则在 on-主色 与玻璃字色里挑, 不画光晕 (用户红线)。 */
@Composable
fun LiuliBadge(n: Int, muted: Boolean = false, modifier: Modifier = Modifier) {
    WithLiuli(if (muted) MUTED_BADGE else LiuliRecipes.brand, CircleShape) { skin, engine ->
        val c = Aioa.colors
        val bg = if (engine) Modifier else Modifier.clip(CircleShape).background(if (muted) c.text.copy(alpha = MUTED_BADGE.alpha) else c.accent)
        val fg = when {
            engine -> c.text
            muted -> c.textSecondary
            else -> c.onAccent
        }
        Box(modifier.height(BADGE_H).widthIn(min = BADGE_H).then(skin).then(bg).padding(horizontal = 5.dp), contentAlignment = Alignment.Center) {
            Text(if (n > BADGE_MAX) "$BADGE_MAX+" else "$n", fg, BADGE_SP, weight = FontWeight.Medium)
        }
    }
}

/** 折叠组的标题 (pin-groups.css .liuli-pin-heading): 28 高, 12 号 600 次要色, 箭头 14 靠右, 收起时转 -90°。 */
@Composable
fun LiuliHeading(text: String, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier, lead: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    val turn = liuliTurn(open)
    Row(
        modifier.fillMaxWidth().height(HEAD_H).pressState({}, onToggle),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        lead?.invoke()
        Text(text, c.textSecondary, HEAD_SP, weight = FontWeight.SemiBold)
        Spacer(Modifier.weight(1f))
        Icon("chevron-down", c.textSecondary, HEAD_CHEVRON, Modifier.rotate(turn))
    }
}

/** 星标开关: 星标后整颗填第三色, 切换时弹一下 (motion.css liuli-tab-bounce)。 */
@Composable
fun LiuliStar(on: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val path = remember { PathParser().parsePathString(STAR_PATH).toPath() }
    Box(modifier.size(STAR_BOX).pressState({}, onToggle), contentAlignment = Alignment.Center) {
        Box(Modifier.liuliBounce(on), contentAlignment = Alignment.Center) {
            if (on) Canvas(Modifier.size(STAR_ICON)) { scale(size.width / VIEWPORT, size.height / VIEWPORT, pivot = Offset.Zero) { drawPath(path, c.tertiary) } }
            else Icon("star", c.textSecondary, STAR_ICON)
        }
    }
}
