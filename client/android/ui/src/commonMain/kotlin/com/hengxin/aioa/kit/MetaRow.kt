// HX-UI: Item (media + content + actions)。参考图 (grok-cards, activity-card) 的列表行: 40 玻璃图标块, 标题 15 + 灰元信息 12, 右侧数值 15 + 状态 12, 行间不画线。
package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** 玻璃图标块的边长; 行高 = 它 + 上下 12。 */
val META_LEAD = 40.dp
private val META_PAD_H = 16.dp
private val META_PAD_V = 12.dp
private val META_GAP = 12.dp
private val META_ICON = 18.dp
private val META_PRESS_INSET = 8.dp
private const val META_TITLE_SP = 15
private const val META_SUB_SP = 12
private const val META_DIM = 0.45f
// 元信息比次要色再淡一档 (参考图的灰字), 只用于第二行
private const val META_FADE = 0.8f

/** 40 玻璃图标块: 深色是玻璃 (白 7% 底 + 白 10% 细边), 浅色是浅底; tint 给语义色或插件色, 默认正文色。 */
@Composable
fun GlassGlyph(icon: String, tint: Color = Color.Unspecified, size: Dp = META_LEAD) = GlassBox(size) { Icon(icon, tint.takeOrElse { Aioa.colors.text }, META_ICON) }

/** 玻璃图标块的底座: 内容不是 lucide 图标时用 (头像, 首字, 品牌字标)。 */
@Composable
fun GlassBox(size: Dp = META_LEAD, content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(AioaShape.control)
    val base = Modifier.size(size)
    // 有壁纸时是琉璃内嵌小卡, 图标色按这块算
    WithLiuli(LiuliRecipes.card, shape) { liuli, engine ->
        val skin = when {
            engine -> base.then(liuli)
            Aioa.tokens.dark -> base.aioaSurface(AioaSurface.glass, shape).clip(shape)
            else -> base.clip(shape).background(Aioa.colors.surfaceAlt)
        }
        Box(skin, contentAlignment = Alignment.Center) { content() }
    }
}

/**
 * 一行: lead (多为 [GlassGlyph]) + 标题 15 / 元信息 12 (灰) + 右侧数值 15 / 状态 12; 行间不画线, 靠留白分开。
 * value / status 的颜色给语义色时只点这两处; mono 的元信息用等宽数字 (计数, 时间)。onLong 给长按菜单。
 */
@Composable
fun MetaRow(
    title: String,
    meta: String = "",
    modifier: Modifier = Modifier,
    value: String = "",
    status: String = "",
    valueColor: Color = Aioa.colors.text,
    statusColor: Color = Aioa.colors.textSecondary,
    metaColor: Color = Aioa.colors.textSecondary.copy(alpha = META_FADE),
    selected: Boolean = false,
    dim: Boolean = false,
    lead: (@Composable () -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    // 长按 (会话行的动作菜单); 和点按在同一个手势里分辨, 外面再套一层会被点按吃掉
    onLong: (() -> Unit)? = null,
    // 按下时铺主色圆角块 (琉璃会话列表, #255 §5.1)
    pressTint: Boolean = false,
) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    val press by animateFloatAsState(if (pressed && pressTint) 1f else 0f, tween(AioaMotion.PRESS_MS, easing = AioaMotion.standard))
    val tint = c.accent.copy(alpha = Liuli.PRESS_ALPHA)
    val bg = if (selected) Modifier.background(c.surfaceAlt) else Modifier
    Row(
        modifier.fillMaxWidth().then(bg).drawBehind { if (press > 0f) pressBlock(tint.copy(alpha = tint.alpha * press)) }
            .pointerInput(onClick, onLong) {
                detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { onClick?.invoke() }, onLongPress = onLong?.let { l -> { _: Offset -> l() } })
            }.alpha(if (dim) META_DIM else 1f)
            .heightIn(min = META_LEAD + META_PAD_V * 2).padding(horizontal = META_PAD_H, vertical = META_PAD_V),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(META_GAP),
    ) {
        lead?.invoke()
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, c.text, META_TITLE_SP)
            if (meta.isNotEmpty()) Text(meta, metaColor, META_SUB_SP)
        }
        if (value.isNotEmpty() || status.isNotEmpty()) {
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                if (value.isNotEmpty()) Text(value, valueColor, META_TITLE_SP, weight = FontWeight.Medium)
                if (status.isNotEmpty()) Text(status, statusColor, META_SUB_SP)
            }
        }
        end?.invoke()
    }
}

private fun DrawScope.pressBlock(color: Color) {
    val inset = META_PRESS_INSET.toPx()
    val r = AioaShape.container.toPx()
    drawRoundRect(color, Offset(inset, 0f), Size(size.width - inset * 2, size.height), CornerRadius(r, r))
}

/** 一组 [MetaRow]: 与分组列表同一种板 (深色石墨, 浅色细边), 上下各留 4, 行间无线。 */
@Composable
fun MetaGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    ListGroup(modifier) { Column(Modifier.padding(vertical = 4.dp), content = content) }
}

/** 行尾箭头 (可点进下一页的行), 与 MetaRow 的状态同色。 */
@Composable
fun MetaChevron() = Icon("chevron-right", Aioa.colors.textSecondary, 16.dp)
