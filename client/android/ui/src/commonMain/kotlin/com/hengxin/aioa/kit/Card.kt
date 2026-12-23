package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp


/** 组件的四种非正常状态, 加上正常的 Ready。 */
sealed interface CardState {
    data object Ready : CardState
    data object Loading : CardState
    data object Empty : CardState
    data class Error(val reason: String) : CardState
    data class Stale(val lastUpdate: String) : CardState
}

/**
 * 点按 (#888): `pressable { ... }` 的尾随 lambda 是点按。#694 给 pressable 加了末位参数 onLongClick 之后,
 * 尾随 lambda 落到了 onLongClick 上, 各处 `pressable { }` (长按菜单各项, 导航, 搜索框清空...) 只有长按才生效; 这个重载把它接回点按。
 */
fun Modifier.pressable(onClick: () -> Unit): Modifier = pressable(onClick = onClick, onLongClick = null)

/** 按下微缩 (0.96, press 弹簧 0.15s 临界附近, 可打断; 减少动画时不缩): 只动 graphicsLayer 的缩放, 不触发重新布局。 */
fun Modifier.pressable(onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null): Modifier = this.then(
    Modifier.composed {
        var pressed by remember { mutableStateOf(false) }
        val still = LocalReduceMotion.current
        val scale by animateFloatAsState(
            if (pressed && !still) HxMotion.CARD_SCALE else 1f,
            HxMotion.press(),
        )
        graphicsLayer { scaleX = scale; scaleY = scale }
            .pointerInput(onClick, onLongClick) {
                detectTapGestures(
                    onPress = { pressed = true; tryAwaitRelease(); pressed = false },
                    onLongPress = onLongClick?.let { f -> { _ -> f() } },
                    onTap = { onClick?.invoke() },
                )
            }
    },
)

/** 卡片外壳: 浅色是浅底加 0.5 极细描边 (同 ListGroup); 深色是石墨板 (T1: 比底亮一档 + 顶亮底暗的亮边), 不用阴影。 */
@Composable
fun Card(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, onLongClick: (() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    val m = Aioa.metrics
    val shape = RoundedCornerShape(m.radius)
    val backdrop = LocalBackdrop.current
    val base = modifier.fillMaxWidth().pressable(onClick, onLongClick)
    // 有壁纸时卡片是玻璃, 否则是实色面; 琉璃首页与岛弹层里是内嵌小卡 (dsh style-guide 6.2.2: 圆角 10, acrylic 50%)
    val liuli = LocalLiuli.current
    val skin = when {
        liuli -> base.liuliWash(RoundedCornerShape(Liuli.radiusSm))
        backdrop != null -> base.glass(backdrop, m.radius)
        Aioa.tokens.dark -> base.aioaSurface(AioaSurface.slab, shape).clip(shape)
        else -> base.clip(shape).background(c.surface).border(HAIRLINE, c.border, shape)
    }
    Column(
        skin.padding(m.padding),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

/** 卡片头: 图标 + 标题 + 右侧来源小标记。 */
@Composable
fun CardHeader(icon: String, title: String, source: String? = null) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, c.textSecondary, 16.dp)
        Spacer(Modifier.width(6.dp))
        Text(title, c.textSecondary, 13, Modifier.weight(1f))
        source?.let { Text(it, c.textSecondary.copy(alpha = 0.7f), 11) }
    }
}

/** 数值卡: 当前值 + 单位 + 变化, 右侧迷你折线; 数字变化时上下滚动。 */
@Composable
fun StatCard(
    icon: String,
    title: String,
    value: Float,
    unit: String,
    state: CardState = CardState.Ready,
    delta: String? = null,
    trend: List<Float> = emptyList(),
    source: String? = null,
    onClick: (() -> Unit)? = null,
) {
    val c = Aioa.colors
    Card(onClick = onClick) {
        CardHeader(icon, title, source)
        // 加载 / 空 / 出错 / 有值之间原地交叉淡入 (#1107), 同一类状态里数值变化不重播
        KitSwap(state, label = "card-state", contentKey = { it::class }) { state -> when (state) {
            CardState.Loading -> KitLoading(rows = 1)
            CardState.Empty -> KitQuiet("暂无数据")
            is CardState.Error -> KitError(state.reason)
            else -> Row(verticalAlignment = Alignment.Bottom) {
                val stale = state is CardState.Stale
                Row(Modifier.alpha(if (stale) 0.5f else 1f), verticalAlignment = Alignment.Bottom) {
                    HxNumber(fmt(value)) { Text(it, c.text, 28, weight = FontWeight.SemiBold) }
                    Spacer(Modifier.width(3.dp))
                    Text(unit, c.textSecondary, 14, Modifier.padding(bottom = 5.dp))
                }
                Spacer(Modifier.width(8.dp))
                if (trend.size > 1) {
                    Box(Modifier.weight(1f), contentAlignment = Alignment.BottomEnd) {
                        Sparkline(trend, Modifier.widthIn(max = 72.dp).fillMaxWidth().height(28.dp))
                    }
                } else Spacer(Modifier.weight(1f))
            }
        } }
        val foot = when {
            state is CardState.Stale -> "已过期 · 最后更新 ${state.lastUpdate}" to c.warning
            delta != null && state == CardState.Ready -> delta to c.textSecondary
            else -> null
        }
        foot?.let { (t, color) -> Text(t, color, 12) }
    }
}

private val NUMBER_RE = Regex("-?\\d+(\\.\\d+)?")

private fun numberOf(s: String): Double? = NUMBER_RE.find(s.replace(",", ""))?.value?.toDoubleOrNull()

/**
 * 数字变化 (motion.md 2): 新值从下 (增大) 或上 (减小) 半格 snappy 滑入 + fadeInFast, 旧值反向滑出 + fadeOutFast, 宽度 snappy;
 * 首次直接出值; 认不出数字时按增大; 减弱时直接换值。
 */
@Composable
fun HxNumber(value: String, modifier: Modifier = Modifier, content: @Composable (String) -> Unit) {
    val still = LocalReduceMotion.current
    AnimatedContent(
        value,
        modifier,
        transitionSpec = {
            if (still) EnterTransition.None togetherWith ExitTransition.None
            else {
                val from = numberOf(initialState)
                val to = numberOf(targetState)
                val d = if (from != null && to != null && to < from) -1 else 1
                (slideInVertically(HxMotion.snappy(IntOffset.VisibilityThreshold)) { d * it / 2 } + fadeIn(HxMotion.fadeInFast())) togetherWith
                    (slideOutVertically(HxMotion.snappy(IntOffset.VisibilityThreshold)) { -d * it / 2 } + fadeOut(HxMotion.fadeOutFast())) using
                    SizeTransform(clip = false) { _, _ -> HxMotion.snappy(IntSize.VisibilityThreshold) }
            }
        },
        label = "number",
    ) { content(it) }
}

/** 状态小圆点。 */
@Composable
fun Dot(color: Color) {
    Box(Modifier.size(8.dp).clip(CircleShape).background(color))
}

/** 统一文字入口, 数字用等宽数字; 默认单行省略, 气泡等长文传 maxLines; tight: 多行也用单行行高 (只有一行时版面不变)。 */
@Composable
fun Text(
    text: String,
    color: Color,
    sizeSp: Int,
    modifier: Modifier = Modifier,
    weight: FontWeight = FontWeight.Normal,
    maxLines: Int = 1,
    tight: Boolean = false,
) {
    BasicText(
        text,
        modifier,
        style = TextStyle(color = color, fontSize = sizeSp.sp, fontWeight = weight, fontFamily = LocalFonts.current.of(sizeSp), letterSpacing = AppleType.tracking(sizeSp).em, fontFeatureSettings = "tnum", lineHeight = if (maxLines > 1 && !tight) (sizeSp * 1.45f).sp else androidx.compose.ui.unit.TextUnit.Unspecified),
        overflow = TextOverflow.Ellipsis,
        maxLines = maxLines,
    )
}
