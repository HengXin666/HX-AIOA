// HX-UI-KT 转场 (#1107): 页面推入返回, 同层替换, 状态切换都从这里取, 数值只来自 Springs 与 AioaMotion (docs/design/ui-spec/motion.md §1 §2)。
package com.hengxin.aioa.kit

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.VisibilityThreshold
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.composed
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize

/** 一层界面在导航里的深度: 推入 = 变深, 返回 = 变浅, 同深 = 平级替换 (标签, 换会话)。 */
interface KitDepth { val depth: Int }

/** 两层之间怎么走, 由深度差决定; 单测 KitTransitionsTest 守这张表。 */
enum class KitStep { Push, Pop, Swap }

fun kitStep(from: Int, to: Int): KitStep = when {
    to > from -> KitStep.Push
    to < from -> KitStep.Pop
    else -> KitStep.Swap
}

object KitMotion {
    // motion.md §2 页面: 新页 100% -> 0, 旧页 0 -> -25%
    const val PAGE_BACK_PART = 4
    // §1.3 crossfade: 旧 100ms 淡出, 新 150ms 淡入且晚 50ms
    const val SWAP_OUT_MS = 100
    const val SWAP_IN_MS = 150
    const val SWAP_DELAY_MS = 50
    // §1.3 fadeInFast / fadeIn 与退场 70%
    const val FADE_FAST_MS = 120
    const val FADE_MS = 180
    const val FADE_FAST_OUT_MS = 85
    const val FADE_OUT_MS = 125
    // §2 菜单与芯片最小缩放
    const val POP_SCALE = 0.92f
    // §2 按钮按下: 主按钮 0.97
    const val TAP_SCALE = 0.97f

    fun offsetPage(): FiniteAnimationSpec<IntOffset> = spring(1f, 158f, IntOffset.VisibilityThreshold)
    fun offsetSmooth(): FiniteAnimationSpec<IntOffset> = spring(1f, 247f, IntOffset.VisibilityThreshold)
    fun offsetSnappy(): FiniteAnimationSpec<IntOffset> = spring(0.85f, 439f, IntOffset.VisibilityThreshold)
    fun sizeSmooth(): FiniteAnimationSpec<IntSize> = spring(1f, 247f, IntSize.VisibilityThreshold)
    fun <T> fadeIn(ms: Int = FADE_MS, delay: Int = 0): FiniteAnimationSpec<T> = tween(ms, delay, AioaMotion.easeOut)
    fun <T> fadeOut(ms: Int = FADE_OUT_MS): FiniteAnimationSpec<T> = tween(ms, easing = AioaMotion.easeOut)
    /** 颜色与选中态 (§1.3 color 180ms, 不过冲)。 */
    fun <T> color(): FiniteAnimationSpec<T> = tween(AioaMotion.STATE_MS, easing = AioaMotion.easeOut)
    /** 按下回弹 (§1.2 press)。 */
    fun <T> press(): FiniteAnimationSpec<T> = spring(0.86f, 1755f)
}

/** 内容替换 (§1.3 crossfade): 不位移, 只交叉淡入; 尺寸变化交给 smooth 弹簧。 */
fun kitSwap(): ContentTransform = ContentTransform(
    fadeIn(KitMotion.fadeIn(KitMotion.SWAP_IN_MS, KitMotion.SWAP_DELAY_MS)),
    fadeOut(KitMotion.fadeOut(KitMotion.SWAP_OUT_MS)),
    sizeTransform = SizeTransform(clip = false) { _, _ -> KitMotion.sizeSmooth() },
)

/**
 * 页面转场 (§2 页面推入/弹出): 推入时新页从右整页滑入盖住旧页, 旧页退 25% 并淡去; 返回反过来, 被盖的页在下面。
 * 平级替换 (同深) 只交叉淡入。减弱动态效果时一律交叉淡入 (§1.4: 位移换成淡入淡出)。
 */
fun kitPageTransform(step: KitStep, still: Boolean): ContentTransform {
    if (still || step == KitStep.Swap) return kitSwap()
    val push = step == KitStep.Push
    val enter: EnterTransition = slideInHorizontally(KitMotion.offsetPage()) { w -> if (push) w else -w / KitMotion.PAGE_BACK_PART } +
        fadeIn(KitMotion.fadeIn(if (push) KitMotion.FADE_FAST_MS else KitMotion.FADE_MS))
    val exit: ExitTransition = slideOutHorizontally(KitMotion.offsetPage()) { w -> if (push) -w / KitMotion.PAGE_BACK_PART else w } +
        fadeOut(KitMotion.fadeOut(if (push) KitMotion.FADE_MS else KitMotion.FADE_OUT_MS * 2))
    // 返回时露出来的那页在下面, 被拿走的那页盖在上面滑走
    return ContentTransform(enter, exit, targetContentZIndex = if (push) 1f else -1f, sizeTransform = null)
}

/** 按深度自动推入 / 返回 / 平级的页面容器; 页面只给 target 与怎么画, 方向与时长都在这里。 */
@Composable
fun <S : KitDepth> KitPages(target: S, modifier: Modifier = Modifier, label: String = "pages", contentKey: (S) -> Any? = { it }, content: @Composable (S) -> Unit) {
    val still = LocalReduceMotion.current
    AnimatedContent(
        targetState = target,
        modifier = modifier,
        transitionSpec = { kitPageTransform(kitStep(initialState.depth, targetState.depth), still) },
        contentAlignment = Alignment.TopStart,
        label = label,
        contentKey = contentKey,
    ) { content(it) }
}

/** 状态切换 (加载 -> 内容 -> 空 -> 出错, 选中项换内容): 原地交叉淡入, 高度跟着 smooth 变; key 相同不重播。 */
@Composable
fun <S> KitSwap(target: S, modifier: Modifier = Modifier, label: String = "swap", contentKey: (S) -> Any? = { it }, content: @Composable (S) -> Unit) {
    val still = LocalReduceMotion.current
    AnimatedContent(
        targetState = target,
        modifier = modifier,
        transitionSpec = { if (still) (fadeIn(KitMotion.fadeIn(KitMotion.FADE_FAST_MS)) togetherWith fadeOut(KitMotion.fadeOut(KitMotion.FADE_FAST_OUT_MS))) else kitSwap() },
        label = label,
        contentKey = contentKey,
    ) { content(it) }
}

/** 行内出现与消失 (错误文字, 提示行, 展开区): 高度 smooth 展开 + fadeInFast; 退场更快。 */
fun kitRevealIn(): EnterTransition = expandVertically(KitMotion.sizeSmooth(), expandFrom = Alignment.Top) + fadeIn(KitMotion.fadeIn(KitMotion.FADE_FAST_MS))
fun kitRevealOut(): ExitTransition = shrinkVertically(KitMotion.sizeSmooth(), shrinkTowards = Alignment.Top) + fadeOut(KitMotion.fadeOut(KitMotion.FADE_FAST_OUT_MS))

/** 小件出现 (芯片, 角标, 浮钮): 从 0.92 缩放 snappy + fadeInFast, 不从 0 出现。 */
fun kitPopIn(): EnterTransition = scaleIn(spring(0.85f, 439f), KitMotion.POP_SCALE) + fadeIn(KitMotion.fadeIn(KitMotion.FADE_FAST_MS))
fun kitPopOut(): ExitTransition = scaleOut(spring(1f, 439f), KitMotion.POP_SCALE) + fadeOut(KitMotion.fadeOut(KitMotion.FADE_FAST_OUT_MS))

/** 从下方浮起 (横幅, 浮层里的整块): 8dp 级位移用 smooth, 只在首次进入。 */
fun kitRiseIn(): EnterTransition = slideInVertically(KitMotion.offsetSmooth()) { it / 8 } + fadeIn(KitMotion.fadeIn())
fun kitSinkOut(): ExitTransition = slideOutVertically(KitMotion.offsetSmooth()) { it / 8 } + fadeOut(KitMotion.fadeOut())

/** 错误抖动 (§2): 只在出现新的非空错误时播一次, translateX 0,-6,6,-4,4,0 dp 共 320ms; 减弱动态效果时不抖。 */
@Composable
fun rememberKitShake(error: String): Modifier {
    val still = LocalReduceMotion.current
    val x = remember { Animatable(0f) }
    LaunchedEffect(error) {
        if (error.isEmpty() || still) { x.snapTo(0f); return@LaunchedEffect }
        x.snapTo(0f)
        x.animateTo(0f, keyframes {
            durationMillis = SHAKE_MS
            -6f at 50; 6f at 120; -4f at 190; 4f at 255
        })
    }
    return Modifier.graphicsLayer { translationX = x.value * density }
}

private const val SHAKE_MS = 320

/**
 * 可点 (#1107 统一按压): 代替裸 clickable / combinedClickable。不出 Material 水波, 按下以 press 弹簧缩到 scale (默认 0.97, motion.md §2 按钮),
 * 保留点击语义与无障碍; 减弱动态效果或禁用时不缩。
 */
fun Modifier.kitClickable(enabled: Boolean = true, onLongClick: (() -> Unit)? = null, scale: Float = KitMotion.TAP_SCALE, onClick: () -> Unit): Modifier = composed {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val still = LocalReduceMotion.current
    val s by animateFloatAsState(if (pressed && enabled && !still) scale else 1f, KitMotion.press(), label = "tap")
    graphicsLayer { scaleX = s; scaleY = s }
        .combinedClickable(source, null, enabled = enabled, onLongClick = onLongClick, onClick = onClick)
}
