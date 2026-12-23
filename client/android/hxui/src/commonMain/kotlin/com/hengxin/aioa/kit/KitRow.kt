// 列表行与设置项的唯一实现 (#535, 规范 docs/design/ui-spec/patterns/list-row.md), 对齐 HX-UI Item 与 Web KitRow。
// 参考图 (grok-cards, activity-card): 40 玻璃图标块, 标题 15 + 灰次行 12, 右侧数值 15 + 状态 12, 行间不画线。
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
import androidx.compose.animation.AnimatedVisibility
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
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** 行首图标块的边长; 行高 = 它 + 上下 8 = 56 (规范的列表行高)。 */
val META_LEAD = 40.dp
private val META_PAD_H = 16.dp
private val META_PAD_V = 8.dp
private val META_GAP = 12.dp
private val META_ICON = 18.dp
private val META_CHEVRON = 16.dp
private val META_PRESS_INSET = 8.dp
private const val META_TITLE_SP = 15
private const val META_SUB_SP = 12
private const val META_DIM = 0.45f
private val META_INDENT = 16.dp
// 元信息就用次要色, 不再淡一档: 再淡在浅色卡上只剩 2.6:1, 低于 4.5:1 的正文对比度
private const val META_FADE = 1f

/** 40 玻璃图标块: 琉璃页 (LocalLiuli) 里是琉璃薄涂, 否则深色是玻璃, 浅色是浅底; tint 给语义色或插件色, 默认正文色。 */
@Composable
fun GlassGlyph(icon: String, tint: Color = Aioa.colors.text, size: Dp = META_LEAD) = GlassBox(size) { Icon(icon, tint, META_ICON) }

/** 玻璃图标块的底座: 内容不是 lucide 图标时用 (头像, 首字, 品牌字标)。 */
@Composable
fun GlassBox(size: Dp = META_LEAD, content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(AioaShape.control)
    val base = Modifier.size(size)
    val skin = when {
        LocalLiuli.current -> base.liuliWash(shape)
        Aioa.tokens.dark -> base.aioaSurface(AioaSurface.glass, shape).clip(shape)
        else -> base.clip(shape).background(Aioa.colors.surfaceAlt)
    }
    Box(skin, contentAlignment = Alignment.Center) { content() }
}

/**
 * 列表行 / 设置项 (唯一一种行): lead (图标块 [GlassGlyph] 或头像) + 标题 15 / 次行 12 + 右侧当前值 15 / 状态 12 + 标签, 再接 end (开关, 箭头 [MetaChevron], ⋯)。
 * 行间不画线, 靠留白分开; value 的语义色只点在值上。onClick 整行可点, onLong 长按菜单。
 * open 非空表示可就地展开 (画上下箭头), detail 是展开后的内容; below 常驻在文字下面 (进度, 按钮)。
 */
@Composable
fun KitRow(
    title: String,
    sub: String = "",
    modifier: Modifier = Modifier,
    value: String? = null,
    status: String = "",
    valueTone: KitTone = KitTone.Default,
    valueColor: Color? = null,
    statusColor: Color? = null,
    subColor: Color? = null,
    // 标题色: 危险行 (删除, 移出) 给 danger
    titleColor: Color? = null,
    tags: List<KitTag> = emptyList(),
    facts: List<KitFact> = emptyList(),
    selected: Boolean = false,
    dim: Boolean = false,
    indent: Int = 0,
    lead: (@Composable () -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
    open: Boolean? = null,
    onClick: (() -> Unit)? = null,
    // 长按 (会话行的动作菜单); 和点按在同一个手势里分辨, 外面再套一层会被点按吃掉
    onLong: (() -> Unit)? = null,
    // 按下时铺主色圆角块 (琉璃会话列表, #255 §5.1)
    pressTint: Boolean = false,
    // 次行最多几行: 设置说明, 插件列表的史低 / 目标不该被省略号吃掉
    subLines: Int = 1,
    below: (@Composable ColumnScope.() -> Unit)? = null,
    detail: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Aioa.colors
    var pressed by remember { mutableStateOf(false) }
    // 按下底色只走补间 (透明度不过冲); 可点的行按下缩 0.97 (press 弹簧), 不叠 ripple
    val press by animateFloatAsState(if (pressed && pressTint) 1f else 0f, if (pressed) HxMotion.fadeInFast() else HxMotion.fadeOutFast(), label = "rowTint")
    val still = LocalReduceMotion.current
    val tap = onClick != null || onLong != null
    val squeeze by animateFloatAsState(if (pressed && tap && !still) HxMotion.PRESS_SCALE else 1f, HxMotion.press(), label = "rowPress")
    val turn by animateFloatAsState(if (open == true) 180f else 0f, hxSpec(HxMotion.snappy()), label = "rowChevron")
    val tint = c.accent.copy(alpha = Liuli.PRESS_ALPHA)
    // 选中底色渐变 (motion.md §1.3 color), 不硬切
    val sel by androidx.compose.animation.animateColorAsState(if (selected) c.surfaceAlt else c.surfaceAlt.copy(alpha = 0f), HxMotion.color(), label = "row-sel")
    val bg = Modifier.background(sel)
    val textStart = META_PAD_H + if (lead != null) META_LEAD + META_GAP else 0.dp
    Column(modifier.fillMaxWidth().padding(start = META_INDENT * indent).alpha(if (dim) META_DIM else 1f)) {
        Row(
            Modifier.fillMaxWidth().graphicsLayer { scaleX = squeeze; scaleY = squeeze }.then(bg).drawBehind { if (press > 0f) pressBlock(tint.copy(alpha = tint.alpha * press)) }
                .pointerInput(onClick, onLong) {
                    detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { onClick?.invoke() }, onLongPress = onLong?.let { l -> { _: Offset -> l() } })
                }
                .heightIn(min = META_LEAD + META_PAD_V * 2).padding(horizontal = META_PAD_H, vertical = META_PAD_V),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(META_GAP),
        ) {
            lead?.invoke()
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, titleColor ?: c.text, META_TITLE_SP)
                if (sub.isNotEmpty()) Text(sub, subColor ?: c.textSecondary.copy(alpha = META_FADE), META_SUB_SP, maxLines = subLines)
                if (facts.isNotEmpty()) KitFacts(facts)
            }
            val v = value.orEmpty()
            if (v.isNotEmpty() || status.isNotEmpty() || tags.isNotEmpty()) {
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    if (v.isNotEmpty()) Text(v, valueColor ?: valueTone.color(c.text), META_TITLE_SP, weight = FontWeight.Medium)
                    if (status.isNotEmpty()) Text(status, statusColor ?: c.textSecondary, META_SUB_SP)
                    if (tags.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { tags.forEach { t -> KitTagChip(t, t.tone.color(c.textSecondary)) } }
                }
            }
            // 一个向下的箭头, 展开时 snappy 转到朝上 (停稳时与 chevron-up 同形)
            if (open != null) Icon(KIT_ICON_CLOSED, c.textSecondary, META_CHEVRON, Modifier.rotate(turn))
            end?.invoke()
        }
        // 展开内容: 高度 smooth + 淡入 (kitRevealIn), 收起反向
        val tailPad = Modifier.padding(start = textStart, end = META_PAD_H, bottom = 12.dp)
        val more: @Composable ColumnScope.(Boolean) -> Unit = { alone ->
            if (detail != null) AnimatedVisibility(open == true, enter = kitRevealIn(), exit = kitRevealOut()) {
                Column(if (alone) tailPad else Modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) { detail() }
            }
        }
        if (below != null) Column(tailPad, verticalArrangement = Arrangement.spacedBy(8.dp)) { below(); more(false) }
        else more(true)
    }
}

private fun DrawScope.pressBlock(color: Color) {
    val inset = META_PRESS_INSET.toPx()
    val r = AioaShape.container.toPx()
    drawRoundRect(color, Offset(inset, 0f), Size(size.width - inset * 2, size.height), CornerRadius(r, r))
}

/** 一组 [KitRow]: 与分组列表同一种板 (深色石墨, 浅色细边), 上下各留 4, 行间无线。 */
@Composable
fun KitRowGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    ListGroup(modifier) { Column(Modifier.padding(vertical = 4.dp), content = content) }
}

/** 行尾箭头 (可点进下一页的行), 与 KitRow 的状态同色。 */
@Composable
fun MetaChevron() = Icon("chevron-right", Aioa.colors.textSecondary, META_CHEVRON)
