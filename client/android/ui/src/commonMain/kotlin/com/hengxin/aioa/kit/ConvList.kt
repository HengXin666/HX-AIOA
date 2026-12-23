// HX-UI: Item。琉璃会话列表 (#256): 排法与状态照 qqnt-liuli-theme assets/layout.css .recent-contact-item 与 lists.css (圆角 12, 外边距 0 6, 按下 brand 8%, 未读名字 600, 免打扰灰胶囊与摘要 0.72,
// 头像放大 1.06, 群头像圆角 12 好友圆形, 选中实底), 字号照 typography.css (名 14 / 500, 摘要 12, 时间 11 on-glass-3); 置顶组照 pin-groups.css (底板 acrylic 28% + brand 9%, 标题 "置顶 · N", 收起时不画底板); 行高按手机 64。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.rememberTransition
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.IntOffset
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.ui.unit.dp

/** 会话头像直径 (仓库 KitRow 的 40)。 */
val CONV_AVATAR = META_LEAD
// layout.css: 行圆角 12, 左右外边距 6; 内边距补到 KitRow 的 16
private val ROW_MARGIN = 6.dp
private val ROW_PAD_H = 10.dp
private val ROW_PAD_V = 12.dp
private val ROW_GAP = 12.dp
private const val TITLE_SP = 14
private const val PREVIEW_SP = 12
private const val TIME_SP = 11
private const val LETTER_SP = 15
// 免打扰摘要 0.72 (lists.css §3)。未读不画左侧光条 (用户 2026-12-04: 不要), 只靠加粗名称 + 未读数
private const val MUTED_SUMMARY = 0.72f
// pin-groups.css: 底板 acrylic 28% 叠 brand 9%; 收起时只剩标题 (不留空底板); 时间列左侧 11 的图钉
private const val PIN_WASH = 0.09f
private val PIN_ICON = 11.dp
private val PIN_HEAD_PAD = 12.dp
// lists.css 278-291 选中: 上下内缩 2, 顶部 10% 高光渐变到 55%, 1px 白 10% 内描边, 投影 0 6 16 -6 选中色 0.6
private val SEL_INSET = 2.dp
private const val SEL_SPECULAR = 0.1f
private const val SEL_SPECULAR_STOP = 0.55f
private val SEL_SHADOW = 16.dp
private val SEL_SHADOW_Y = 6.dp
private val SEL_SHADOW_SPREAD = (-6).dp
private const val SEL_SHADOW_ALPHA = 0.6f
// index.js 1047-1100: 小字对比阈值 4.5, 摘要 / 时间从 84% / 76% 起往主字加重
private const val MIN_CONTRAST = 4.5f
private const val SUMMARY_MIX = 0.84f
private const val META_MIX = 0.76f
private const val MIX_STEP = 0.02f

/** 一行会话的数据: 名称, 预览 (已拼好 "发送人: 内容"), 时间, 未读, 免打扰。 */
data class ConvLine(val title: String, val preview: String, val time: String, val unread: Int = 0, val muted: Boolean = false)

/** 在置顶组里的位置: 决定组底板的哪几个角是圆的 (pin-groups.css data-liuli-pin first / last / single)。 */
enum class PinPos { First, Middle, Last, Single }

/** 置顶组底板的颜色 (pin-groups.css --ll-pin-surface + --ll-pin-wash)。 */
@Composable
private fun pinPlate() = Aioa.colors.accent.copy(alpha = PIN_WASH).compositeOver(Aioa.colors.acrylic.copy(alpha = Liuli.PIN_WASH))

private fun DrawScope.plate(pos: PinPos, color: Color) {
    val r = CornerRadius(Liuli.radiusRow.toPx())
    val top = if (pos == PinPos.First || pos == PinPos.Single) r else CornerRadius.Zero
    val bottom = if (pos == PinPos.Last || pos == PinPos.Single) r else CornerRadius.Zero
    val inset = ROW_MARGIN.toPx()
    val path = Path().apply { addRoundRect(RoundRect(inset, 0f, size.width - inset, size.height, top, top, bottom, bottom)) }
    drawPath(path, color)
}

/** 选中行的三档字色: 名字, 摘要, 时间。 */
@Immutable
data class SelectionInk(val title: Color, val summary: Color, val meta: Color)

/**
 * 选中行的字色 (index.js syncSelectionContrast, 选中浓度 100%): 主字取玻璃字与 on-selected 里对比高的, 不到 4.5 换黑或白;
 * 摘要 / 时间从主字 84% / 76% 混选中色起步, 每次加重 2%, 直到对比够 4.5。
 */
fun selectionInk(selected: Color, onSelected: Color, glass: Color): SelectionInk {
    var ink = if (contrastOf(glass, selected) > contrastOf(onSelected, selected)) glass else onSelected
    if (contrastOf(ink, selected) < MIN_CONTRAST) ink = if (contrastOf(Color.Black, selected) > contrastOf(Color.White, selected)) Color.Black else Color.White
    fun support(from: Float): Color {
        var w = from
        while (w <= 1f) {
            val k = lerp(selected, ink, w)
            if (contrastOf(k, selected) >= MIN_CONTRAST) return k
            w += MIX_STEP
        }
        return ink
    }
    return SelectionInk(ink, support(SUMMARY_MIX), support(META_MIX))
}

/** 选中的底板 (lists.css 278-291): 选中色 (主色) 实底 + 顶部高光 + 内描边 + 选中色投影, 上下各缩 2。 */
@Composable
private fun SelectedPlate(modifier: Modifier) {
    val sel = Aioa.colors.accent
    val shape = RoundedCornerShape(Liuli.radiusRow)
    Box(
        modifier.padding(vertical = SEL_INSET)
            .dropShadow(shape, Shadow(SEL_SHADOW, sel.copy(alpha = SEL_SHADOW_ALPHA), spread = SEL_SHADOW_SPREAD, offset = DpOffset(0.dp, SEL_SHADOW_Y)))
            .clip(shape).background(sel)
            .background(Brush.verticalGradient(0f to Color.White.copy(alpha = SEL_SPECULAR), SEL_SPECULAR_STOP to Color.White.copy(alpha = 0f)))
            .border(1.dp, Color.White.copy(alpha = SEL_SPECULAR), shape),
    )
}

/**
 * 会话行: 头像 | 名称 / 预览 | 右列上时间, 下未读数 (与预览行对齐, 绝不和时间同一行)。
 * 行间无线; 按下 = 桌面 hover 态 (brand 8% 底 160ms, 头像放大 1.06 220ms) + 整行微缩 0.98 (press 弹簧, motion.md 2); 未读数弹出 / 收起 (motion.md 3.9)。pin 给了就画置顶组底板。
 * selected: 平板双栏里当前打开的会话 (选中实底, 字按对比度挑, 名字 600, 角标不带光)。
 */
@Composable
fun ConvRow(line: ConvLine, lead: @Composable () -> Unit, modifier: Modifier = Modifier, onClick: () -> Unit = {}, onLong: (() -> Unit)? = null, pin: PinPos? = null, selected: Boolean = false) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val tint = liuliStateTint(pressed)
    val grow by animateFloatAsState(if (pressed) LiuliMotion.AVATAR_SCALE else 1f, liuliSpec(tween(LiuliMotion.DUR_MS, easing = LiuliMotion.ease)), label = "avatar")
    val unread = line.unread > 0
    val plateColor = if (pin != null) pinPlate() else null
    val ink = if (selected) remember(c.accent, c.onAccent, c.text) { selectionInk(c.accent, c.onAccent, c.text) } else null
    val summary = ink?.summary ?: c.textSecondary.copy(alpha = if (line.muted) MUTED_SUMMARY else 1f)
    Box(modifier.fillMaxWidth().drawBehind { if (pin != null && plateColor != null) plate(pin, plateColor) }.padding(horizontal = ROW_MARGIN)) {
        if (selected) SelectedPlate(Modifier.matchParentSize())
        Row(
            Modifier.fillMaxWidth().hxPressed(pressed, HxMotion.CARD_SCALE).clip(RoundedCornerShape(Liuli.radiusRow)).background(tint)
                .pressState({ pressed = it }, onClick, onLong)
                .heightIn(min = CONV_AVATAR + ROW_PAD_V * 2).padding(horizontal = ROW_PAD_H, vertical = ROW_PAD_V),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(ROW_GAP),
        ) {
            Box(Modifier.graphicsLayer { scaleX = grow; scaleY = grow }) { lead() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(line.title, ink?.title ?: c.text, TITLE_SP, weight = if (unread || selected) FontWeight.SemiBold else FontWeight.Medium)
                Text(line.preview, summary, PREVIEW_SP)
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                    if (pin != null) Icon("pin", ink?.meta ?: c.textTertiary, PIN_ICON)
                    Text(line.time, ink?.meta ?: c.textTertiary, TIME_SP)
                }
                // 角标位常留 18 高 (与预览行对齐); 未读从 0 变有时弹出, 读完缩回
                Box(Modifier.height(18.dp), contentAlignment = Alignment.CenterEnd) { PopBadge(line.unread, muted = line.muted, glow = !selected) }
            }
        }
    }
}

/** 置顶组的标题: "置顶 · N" + 右侧箭头 (pin-groups.css .liuli-pin-heading, 左距 12); 收起时下面不留底板 (空底板像一条暗条)。 */
@Composable
fun PinFold(count: Int, open: Boolean, onToggle: () -> Unit, modifier: Modifier = Modifier) {
    LiuliHeading("置顶 · $count", open, onToggle, modifier.fillMaxWidth().padding(horizontal = PIN_HEAD_PAD))
}

/** 预览行: 群里写 "发送人: 内容", 单聊与自己的备忘只写内容。 */
fun previewOf(sender: String?, text: String): String = if (sender.isNullOrEmpty()) text else "$sender: $text"

/** 置顶组里第 i 行 (共 n 行) 的位置。 */
fun pinPos(i: Int, n: Int): PinPos = when {
    n == 1 -> PinPos.Single
    i == 0 -> PinPos.First
    i == n - 1 -> PinPos.Last
    else -> PinPos.Middle
}

/**
 * 会显隐的未读角标 ([LiuliBadge], motion.md 3.9): 从 0 变有时 0.6 -> 1 snappy + fadeInFast 弹出, 变回 0 时缩回 + fadeOutFast;
 * 数字变化 crossfade, 胶囊宽度 snappy。首次组合直接是终态 (不弹); 停稳时不套动画图层 (图层边界会裁掉角标的光晕), 静止画面与 LiuliBadge 相同。
 */
@Composable
fun PopBadge(n: Int, modifier: Modifier = Modifier, muted: Boolean = false, glow: Boolean = true) {
    val vis = remember { MutableTransitionState(n > 0) }
    vis.targetState = n > 0
    // 收起动画里还写最后一个数, 不写 0
    val count = remember { MutableTransitionState(n.coerceAtLeast(1)) }
    if (n > 0) count.targetState = n
    if (vis.isIdle && count.isIdle) {
        if (vis.currentState) Box(modifier) { LiuliBadge(count.currentState, muted, glow = glow) }
    } else {
        AnimatedVisibility(vis, modifier, enter = hxPopIn(HxMotion.BADGE_SCALE), exit = hxPopOut(HxMotion.BADGE_SCALE)) {
            rememberTransition(count, label = "badge").AnimatedContent(
                transitionSpec = { hxCrossfade() using SizeTransform(clip = false) { _, _ -> HxMotion.snappy() } },
                contentAlignment = Alignment.Center,
            ) { k -> LiuliBadge(k, muted, glow = glow) }
        }
    }
}

/** 按下缩放 (motion.md 2): pressed 为真时缩到 scale, 按下与松开都走 press 弹簧; 减弱时不缩。给自己记按下态的琉璃行用 (hxPress 读 InteractionSource)。 */
internal fun Modifier.hxPressed(pressed: Boolean, scale: Float = HxMotion.PRESS_SCALE): Modifier = composed {
    val still = LocalReduceMotion.current
    val k by animateFloatAsState(if (pressed && !still) scale else 1f, HxMotion.press(), label = "press")
    graphicsLayer { scaleX = k; scaleY = k }
}
