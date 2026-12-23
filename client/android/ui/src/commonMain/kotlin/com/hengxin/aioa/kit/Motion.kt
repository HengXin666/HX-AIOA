// HX-UI: motion (spring / ease / duration / reveal)。动效令牌唯一的家, 数值与用法见 docs/design/ui-spec/motion.md 第 1 节; 琉璃皮的关键帧在 LiuliMotion.kt。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.TweenSpec
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.interaction.InteractionSource
import androidx.compose.foundation.lazy.LazyItemScope
import androidx.compose.ui.unit.IntOffset
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * 动效令牌。空间属性 (位置, 尺寸, 缩放) 用弹簧, 可打断且保速度; 透明度与颜色用 easeOut 补间, 不过冲。
 * 苹果换算: stiffness = (2π / response)², dampingRatio = 1 - bounce。
 */
object HxMotion {
    // 弹簧 (motion.md 1.2)
    /** 按下与松开 (interactiveSpring 0.15)。 */
    fun <T> press(threshold: T? = null): SpringSpec<T> = spring(0.86f, 1755f, threshold)
    /** 用户亲手触发的小件: 芯片, 角标, 开关拇指, 菜单 (snappy 0.3, bounce 0.15)。 */
    fun <T> snappy(threshold: T? = null): SpringSpec<T> = spring(0.85f, 439f, threshold)
    /** 默认: 列表增删, 展开, 尺寸变化, 横幅 (smooth 0.4)。 */
    fun <T> smooth(threshold: T? = null): SpringSpec<T> = spring(1f, 247f, threshold)
    /** 页面推入弹出, 弹层, 抽屉 (smooth 0.5)。 */
    fun <T> page(threshold: T? = null): SpringSpec<T> = spring(1f, 158f, threshold)
    /** 只给抛掷结束, 表情回应, 完成勾与失败 "!" (bouncy 0.5, bounce 0.3); 一屏同时最多一个。 */
    fun <T> bouncy(threshold: T? = null): SpringSpec<T> = spring(0.7f, 158f, threshold)
    /** 大面积: 材质渐入, 图表首次描线 (smooth 0.6)。 */
    fun <T> gentle(threshold: T? = null): SpringSpec<T> = spring(1f, 110f, threshold)

    // 淡入与颜色 (motion.md 1.3)
    val easeOut = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    const val FADE_IN_FAST_MS = 120
    const val FADE_IN_MS = 180
    const val FADE_OUT_FAST_MS = 85
    const val FADE_OUT_MS = 125
    const val CROSS_OUT_MS = 100
    const val CROSS_IN_MS = 150
    const val CROSS_DELAY_MS = 50
    const val COLOR_MS = 180
    fun <T> fadeInFast(): TweenSpec<T> = tween(FADE_IN_FAST_MS, easing = easeOut)
    fun <T> fadeIn(): TweenSpec<T> = tween(FADE_IN_MS, easing = easeOut)
    fun <T> fadeOutFast(): TweenSpec<T> = tween(FADE_OUT_FAST_MS, easing = easeOut)
    fun <T> fadeOut(): TweenSpec<T> = tween(FADE_OUT_MS, easing = easeOut)
    fun <T> color(): TweenSpec<T> = tween(COLOR_MS, easing = easeOut)

    // 按下缩放: 主按钮与行 0.97, 大卡 0.98, 图标按钮 0.9
    const val PRESS_SCALE = 0.97f
    const val CARD_SCALE = 0.98f
    const val ICON_SCALE = 0.9f
    // 小件出现的起始缩放 (芯片, 菜单 0.9; 角标 0.6), 不从 0 出现
    const val POP_SCALE = 0.9f
    const val BADGE_SCALE = 0.6f
    // 位移: 小件 4 到 8, 卡片 12 到 16
    val SMALL_DROP = 6.dp
    val CARD_DROP = 12.dp

    // 错峰: 每项 30ms, 只排前 6 项, 只在首次进入一屏时
    const val STAGGER_MS = 30
    const val STAGGER_MAX = 6
    fun staggerDelay(index: Int): Int = index.coerceIn(0, STAGGER_MAX) * STAGGER_MS

    // 等待: 转圈晚 200ms 出现, 出现后至少留 300ms; 骨架同样晚 200ms
    const val SPINNER_DELAY_MS = 200L
    const val SPINNER_HOLD_MS = 300L
    // 滚动停下这么久后, 顶左副标题从滚动时间回到状态
    const val SCROLL_SETTLE_MS = 350L
    // 岛弹层升起与收起 (#255 6.2)
    const val SHEET_RISE_MS = 320
    const val SHEET_FALL_MS = 220
    // 骨架呼吸一圈, 不确定进度环一圈
    const val BREATHE_MS = 1200
    const val SPIN_MS = 800
    const val INDETERMINATE_MS = 1400
}

/** 减弱动态效果时直接落到终态, 否则用给的规格。 */
@Composable
fun <T> hxSpec(spec: FiniteAnimationSpec<T>): FiniteAnimationSpec<T> = if (LocalReduceMotion.current) snap() else spec

/** 按下缩放 (motion.md 2 按钮按下): 读 interaction 的按下态, 按下与松开都走 press 弹簧; 减弱时不缩。 */
fun Modifier.hxPress(interaction: InteractionSource, scale: Float = HxMotion.PRESS_SCALE): Modifier = composed {
    val still = LocalReduceMotion.current
    val pressed by interaction.collectIsPressedAsState()
    val k by animateFloatAsState(if (pressed && !still) scale else 1f, HxMotion.press(), label = "press")
    graphicsLayer { scaleX = k; scaleY = k }
}

/**
 * 首次出现 (卡片, 行, 空状态): 透明度 fadeIn, 从下 drop 处 smooth 升到位; index 决定错峰。
 * 只在第一次组合时播, 之后数据刷新不再播。减弱时只淡入。
 */
fun Modifier.hxAppear(index: Int = 0, drop: Dp = HxMotion.CARD_DROP, from: Float = 1f): Modifier = composed {
    val still = LocalReduceMotion.current
    val alpha = remember { Animatable(0f) }
    val rise = remember { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(Unit) {
        val wait = HxMotion.staggerDelay(index)
        alpha.animateTo(1f, tween(HxMotion.FADE_IN_MS, wait, HxMotion.easeOut))
    }
    LaunchedEffect(Unit) {
        if (still) return@LaunchedEffect
        kotlinx.coroutines.delay(HxMotion.staggerDelay(index).toLong())
        rise.animateTo(1f, HxMotion.smooth(0.001f))
    }
    graphicsLayer {
        this.alpha = alpha.value
        translationY = (1f - rise.value) * drop.toPx()
        if (from != 1f) { val s = from + (1f - from) * rise.value; scaleX = s; scaleY = s }
    }
}

/** 小件弹出 (芯片, 菜单, 角标): scale from->1 snappy + fadeInFast; 起点 origin。减弱时只淡入。 */
@Composable
fun hxPopIn(from: Float = HxMotion.POP_SCALE, origin: TransformOrigin = TransformOrigin.Center): EnterTransition =
    if (LocalReduceMotion.current) fadeIn(HxMotion.fadeInFast())
    else scaleIn(HxMotion.snappy(), from, origin) + fadeIn(HxMotion.fadeInFast())

/** 小件收起: 缩到 to + fadeOutFast; 退场比进场快。 */
@Composable
fun hxPopOut(to: Float = 0.95f, origin: TransformOrigin = TransformOrigin.Center): ExitTransition =
    if (LocalReduceMotion.current) fadeOut(HxMotion.fadeOutFast())
    else scaleOut(HxMotion.fadeOutFast(), to, origin) + fadeOut(HxMotion.fadeOutFast())

/** 展开 (折叠段, 错误文字, 次要内容): 从上往下露出, 高度 smooth + fadeIn。减弱时只淡入。 */
@Composable
fun hxExpandIn(): EnterTransition =
    if (LocalReduceMotion.current) fadeIn(HxMotion.fadeIn()) else expandVertically(HxMotion.smooth(), Alignment.Top) + fadeIn(HxMotion.fadeIn())

/** 收起: 高度 smooth + fadeOut。 */
@Composable
fun hxShrinkOut(): ExitTransition =
    if (LocalReduceMotion.current) fadeOut(HxMotion.fadeOut()) else shrinkVertically(HxMotion.smooth(), Alignment.Top) + fadeOut(HxMotion.fadeOut())

/** 内容替换 (状态文字, 计数, 图标): 旧的 100ms 淡出, 新的晚 50ms 用 150ms 淡入, 共 200ms。 */
fun <S> AnimatedContentTransitionScope<S>.hxCrossfade(): ContentTransform =
    fadeIn(tween(HxMotion.CROSS_IN_MS, HxMotion.CROSS_DELAY_MS, HxMotion.easeOut)) togetherWith fadeOut(tween(HxMotion.CROSS_OUT_MS, easing = HxMotion.easeOut))

/** 列表项增删重排 (motion.md 2 列表插入): 新项 fadeIn, 位置 smooth, 远端删除 fadeOutFast; 减弱时直接到位。 */
@Composable
fun LazyItemScope.hxItem(modifier: Modifier = Modifier): Modifier =
    modifier.animateItem(hxSpec(HxMotion.fadeIn()), hxSpec(HxMotion.smooth(IntOffset.VisibilityThreshold)), hxSpec(HxMotion.fadeOutFast()))

// 页面推入时新页从宽度的这一份处滑入 (再远就用淡入替代, motion.md 1.3 位移量)
private const val PUSH_PART = 4

/** 页面推入与返回 (motion.md 2 页面推入): 新页从侧面 1/4 处 page 弹簧滑入并淡入, 旧页反向退 1/4 并更快淡出; forward 为假时反向。减弱时只 crossfade。 */
fun <S> AnimatedContentTransitionScope<S>.hxPush(forward: Boolean, still: Boolean): ContentTransform {
    if (still) return hxCrossfade()
    val dir = if (forward) 1 else -1
    val slide = HxMotion.page(IntOffset.VisibilityThreshold)
    return (slideInHorizontally(slide) { it * dir / PUSH_PART } + fadeIn(HxMotion.fadeIn())) togetherWith
        (slideOutHorizontally(slide) { -it * dir / PUSH_PART } + fadeOut(HxMotion.fadeOutFast()))
}

/** 整页首次出现时按推入的样子进来 (从侧面 1/4 处 page 弹簧滑入 + fadeIn), 给没有包在 AnimatedContent 里的整页用; 减弱时只淡入。 */
fun Modifier.hxPushIn(): Modifier = composed {
    val still = LocalReduceMotion.current
    val alpha = remember { Animatable(0f) }
    val shift = remember { Animatable(if (still) 0f else 1f) }
    LaunchedEffect(Unit) { alpha.animateTo(1f, HxMotion.fadeIn()) }
    LaunchedEffect(Unit) { if (!still) shift.animateTo(0f, HxMotion.page(0.001f)) }
    graphicsLayer { this.alpha = alpha.value; translationX = shift.value * size.width / PUSH_PART }
}
