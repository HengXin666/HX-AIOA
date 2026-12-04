package com.hengxin.aioa.kit

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val GROUP_SHAPE = RoundedCornerShape(AioaShape.container)
private const val LEAD = 36
private const val ROW_PAD = 16
private val LEAD_INSET = (ROW_PAD + LEAD + 12).dp
internal val HAIRLINE = 0.5.dp
// 区块小标题: 上 24 下 8; 页面第一块用 SECTION_FIRST, 别让顶栏下空出一大截
val SECTION_TOP = 24.dp
private val SECTION_BOTTOM = 8.dp
private val SECTION_LINE = 20.dp
val SECTION_FIRST = 4.dp

/** 空间顶部的一句话概况: 小字日期, 大字结论, 一行补充。 */
@Composable
fun SpaceHeader(kicker: String, title: String, sub: String) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(start = 4.dp, top = 18.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(kicker, c.textSecondary, 13)
        Text(title, c.text, 24, weight = FontWeight.SemiBold)
        Text(sub, c.textSecondary, 14)
    }
}

/** 一格数字 (几格并排放在概况下面); 没有图标时只有数字与说明, valueColor 给语义色 (降价绿, 告警红)。 */
@Composable
fun StatTile(icon: String?, value: String, label: String, modifier: Modifier = Modifier, valueColor: Color = Aioa.colors.text, dot: Color? = null) {
    val c = Aioa.colors
    Column(
        modifier.slab(RoundedCornerShape(AioaShape.container)).pointerTap {}.padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        icon?.let { Icon(it, c.textSecondary, 16.dp) }
        Text(value, valueColor, 22, weight = FontWeight.SemiBold)
        // dot: 语义色只点在说明前的圆点上 (KitStats), 数字保持中性色
        if (dot == null) Text(label, c.textSecondary, 12)
        else Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Dot(dot)
            Text(label, c.textSecondary, 12)
        }
    }
}

/** 凸起件底 (次按钮, 输入胶囊, 状态胶囊): 深色是石墨 T2, 浅色是次要底。 */
@Composable
fun Modifier.raisedSkin(shape: Shape): Modifier =
    if (Aioa.tokens.dark) aioaSurface(AioaSurface.raised, shape).clip(shape)
    else clip(shape).background(Aioa.colors.surfaceAlt)

/** 浮层底 (菜单, 回到底部): 琉璃里是琉璃浮层, 深色是 T4 玻璃石墨, 浅色是弹层底加细边。 */
@Composable
fun Modifier.overlaySkin(shape: Shape, radius: androidx.compose.ui.unit.Dp): Modifier = when {
    LocalLiuli.current -> liuliShadow(shape, float = true).liuli(shape)
    Aioa.tokens.dark -> aioaOverlay(shape, null, radius).clip(shape)
    else -> clip(shape).background(Aioa.colors.popover).border(1.dp, Aioa.colors.border, shape)
}

/**
 * 容器底 (ListGroup, MetaGroup, KitBlock, StatTile, DataCard 都经它): 琉璃里是琉璃薄涂 (同 Card),
 * 深色是石墨板 (T1, 自带顶亮底暗的亮边), 浅色是浅底加 0.5 极细描边。
 */
@Composable
fun Modifier.slab(shape: Shape): Modifier = when {
    LocalLiuli.current -> liuliWash(shape)
    Aioa.tokens.dark -> aioaSurface(AioaSurface.slab, shape).clip(shape)
    else -> clip(shape).background(Aioa.colors.surface).border(HAIRLINE, Aioa.colors.border, shape)
}

/** 分组小标题: 标题, 数字, 右边 "全部 >" 这类动作。 */
@Composable
fun SectionTitle(title: String, count: Int = 0, strong: Boolean = false, action: String = "", onAction: () -> Unit = {}, top: Dp = SECTION_TOP) {
    val c = Aioa.colors
    // 右侧动作的点按区是 48 高; 标题行跟着变高, 上边距扣掉多出来的一半, 字的位置不变
    val lift = if (action.isNotEmpty()) (AioaSize.touch - SECTION_LINE) / 2 else 0.dp
    Row(
        // 左缘与组内行的图标对齐 (ROW_PAD), 不是与容器外缘对齐
        Modifier.fillMaxWidth().padding(start = ROW_PAD.dp, end = (ROW_PAD - 4).dp, top = (top - lift).coerceAtLeast(0.dp), bottom = (SECTION_BOTTOM - lift).coerceAtLeast(0.dp)),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(title, c.text, 15, weight = FontWeight.SemiBold)
        if (count > 0) CountChip(count, strong)
        Spacer(Modifier.weight(1f))
        if (action.isNotEmpty()) {
            Row(Modifier.height(AioaSize.touch).clip(RoundedCornerShape(AioaShape.tag)).pointerTap(onAction).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(action, c.textSecondary, 13)
                Icon("chevron-right", c.textSecondary, 14.dp)
            }
        }
    }
}

/** 总览里的一组: 小标题在外, 行在一张浅底圆角容器里, 行间细线 (分组列表)。 */
@Composable
fun HomeSection(
    title: String,
    count: Int = 0,
    strong: Boolean = false,
    action: String = "",
    onAction: () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    SectionTitle(title, count, strong, action, onAction)
    ListGroup(content = content)
}

/** 分组列表的外壳: 浅底圆角容器 (不描边), 里面放 HomeRow (行间细线用 divider); 不要小标题时 (插件界面, 卡片里的列表) 直接用它。 */
@Composable
fun ListGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().slab(GROUP_SHAPE),
        content = content,
    )
}

/** 分隔线 (0.5, 边框色): 行间, 菜单段间, 页内分段; 缩进用 modifier 的 padding, 页面不再自己画 1dp 半透明条。 */
@Composable
fun Hairline(modifier: Modifier = Modifier) = Box(modifier.fillMaxWidth().height(HAIRLINE).background(Aioa.colors.border))

/** 组里的一行: 左图标或头像, 标题与说明, 右边时间与附件; extra 放在文字下面 (按钮, 进度, 走势)。 */
@Composable
fun HomeRow(
    title: String,
    sub: String = "",
    trail: String = "",
    divider: Boolean = false,
    lead: (@Composable () -> Unit)? = null,
    end: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    // 次行最多几行: 要拿来比较的一行 (插件列表的史低 / 目标) 不能被省略号吃掉
    subLines: Int = 1,
    // 次行下面再接一段 (KitRow 的 facts 横排小字), 仍在文字列里
    subContent: (@Composable () -> Unit)? = null,
    // 放最后, 尾随 lambda 落在这里 (文字下面的按钮, 进度等)
    extra: (@Composable ColumnScope.() -> Unit)? = null,
) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().pointerTap { onClick?.invoke() }) {
        if (divider) {
            Hairline(Modifier.padding(start = if (lead != null) LEAD_INSET else ROW_PAD.dp))
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = AioaSize.row).padding(horizontal = ROW_PAD.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            lead?.invoke()
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, c.text, 15)
                if (sub.isNotEmpty()) Text(sub, c.textSecondary, 13, maxLines = subLines)
                subContent?.invoke()
            }
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                if (trail.isNotEmpty()) Text(trail, c.textSecondary, 12)
                end?.invoke()
            }
        }
        if (extra != null) {
            Column(Modifier.padding(start = if (lead != null) LEAD_INSET else ROW_PAD.dp, end = ROW_PAD.dp, bottom = 12.dp), content = extra)
        }
    }
}

/** 行首图标底: 圆角方块, 不用正圆。 */
@Composable
fun Glyph(icon: String, tint: Color = Aioa.colors.text) = GlyphBox { Icon(icon, tint, 18.dp) }

/** 行首图标块的底座: 内容不是 lucide 图标时用 (如 KitPage 没给图标时的品牌字标); 琉璃页 (LocalLiuli) 里是琉璃薄涂, 同 [GlassBox]。 */
@Composable
fun GlyphBox(content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(AioaShape.control - 2.dp)
    val base = Modifier.size(LEAD.dp)
    val skin = when {
        LocalLiuli.current -> base.liuliWash(shape)
        Aioa.tokens.dark -> base.aioaSurface(AioaSurface.glass, shape).clip(shape)
        else -> base.clip(shape).background(Aioa.colors.surfaceAlt)
    }
    Box(skin, contentAlignment = Alignment.Center) {
        content()
    }
}

/** 开关 (HX-UI Switch): 全圆轨道 44x26 + 圆滑块; 浅色开是 success 色, 深色是单色 (开: 白轨黑滑块, 关: 石墨轨); 触控区 48dp。 */
@Composable
fun FlatSwitch(on: Boolean, enabled: Boolean = true, onChange: ((Boolean) -> Unit)? = null) {
    val c = Aioa.colors
    val dark = Aioa.tokens.dark
    val track by animateColorAsState(if (on) (if (dark) c.text else c.success) else (if (dark) Graphite.g4 else c.border), tween(AioaMotion.STATE_MS))
    val knob by animateColorAsState(if (on && dark) c.background else Color.White, tween(AioaMotion.STATE_MS))
    val x by animateDpAsState(if (on) SWITCH_ON_X else SWITCH_GAP, tween(AioaMotion.STATE_MS, easing = AioaMotion.easeOut))
    // 触控区只往上下补到 48: 左右补会让轨道右缘比同列文字缩进 2dp
    Box(Modifier.width(SWITCH_W).height(AioaSize.touch).alpha(if (enabled) 1f else DISABLED).pointerTap { if (enabled) onChange?.invoke(!on) }, contentAlignment = Alignment.Center) {
        Box(Modifier.width(SWITCH_W).height(SWITCH_H).clip(CircleShape).background(track)) {
            Box(Modifier.offset(x = x, y = SWITCH_GAP).size(SWITCH_H - SWITCH_GAP * 2).clip(CircleShape).background(knob))
        }
    }
}

private val SWITCH_W = 44.dp
private val SWITCH_H = 26.dp
private val SWITCH_GAP = 2.dp
private val SWITCH_ON_X = SWITCH_W - SWITCH_H + SWITCH_GAP
private const val DISABLED = 0.5f

/** 状态标签 (不可点): 小圆角, 语义色淡底 + 同色字; 可点的选择用 Chip。 */
@Composable
fun SoftTag(text: String, tone: Color) {
    Text(text, tone, 12, Modifier.clip(RoundedCornerShape(AioaShape.tag)).background(tone.copy(alpha = 0.12f)).padding(horizontal = 6.dp, vertical = 2.dp), weight = FontWeight.SemiBold)
}

/** 细进度条。 */
@Composable
fun ProgressLine(fraction: Float, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Box(modifier.fillMaxWidth().height(4.dp).clip(CircleShape).background(c.surfaceAlt)) {
        Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(4.dp).clip(CircleShape).background(c.text))
    }
}

/** 待办前的方框 (圆角方块, 做完是实心勾)。 */
@Composable
fun CheckBox(done: Boolean) {
    val c = Aioa.colors
    Box(Modifier.size(LEAD.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier.size(20.dp).clip(RoundedCornerShape(AioaShape.tag)).background(if (done) c.text else Color.Transparent)
                .border(1.5.dp, if (done) c.text else c.border, RoundedCornerShape(AioaShape.tag)),
            contentAlignment = Alignment.Center,
        ) { if (done) Icon("check", c.background, 14.dp) }
    }
}
