// HX-UI-KT 转场 (#1107): 页面推入返回, 同层替换, 出现消失, 按压都从这里取, 数值只来自 Motion.kt 的 HxMotion (docs/design/ui-spec/motion.md §1 §2)。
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
import androidx.compose.ui.graphics.TransformOrigin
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

// 推入时旧页退到宽度的这一份 (motion.md §2 页面: 旧页 0 -> -25%)
private const val PAGE_BACK_PART = 4

/** 内容替换 (§1.3 crossfade): 不位移, 只交叉淡入; 尺寸变化交给 smooth 弹簧。 */
fun kitSwap(): ContentTransform = ContentTransform(
    fadeIn(tween(HxMotion.CROSS_IN_MS, HxMotion.CROSS_DELAY_MS, HxMotion.easeOut)),
    fadeOut(tween(HxMotion.CROSS_OUT_MS, easing = HxMotion.easeOut)),
    sizeTransform = SizeTransform(clip = false) { _, _ -> HxMotion.smooth(IntSize.VisibilityThreshold) },
)

/**
 * 页面转场 (§2 页面推入/弹出): 推入时新页从右整页滑入盖住旧页, 旧页退 25% 并淡去; 返回反过来, 被盖的页在下面。
 * 平级替换 (同深) 只交叉淡入。减弱动态效果时一律交叉淡入 (§1.4: 位移换成淡入淡出)。
 */
fun kitPageTransform(step: KitStep, still: Boolean): ContentTransform {
    if (still || step == KitStep.Swap) return kitSwap()
    val push = step == KitStep.Push
    val enter: EnterTransition = slideInHorizontally(HxMotion.page(IntOffset.VisibilityThreshold)) { w -> if (push) w else -w / PAGE_BACK_PART } +
        fadeIn(if (push) HxMotion.fadeInFast() else HxMotion.fadeIn())
    val exit: ExitTransition = slideOutHorizontally(HxMotion.page(IntOffset.VisibilityThreshold)) { w -> if (push) -w / PAGE_BACK_PART else w } +
        fadeOut(if (push) HxMotion.fadeIn() else tween(HxMotion.FADE_OUT_MS * 2, easing = HxMotion.easeOut))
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
        transitionSpec = { if (still) (fadeIn(HxMotion.fadeInFast()) togetherWith fadeOut(HxMotion.fadeOutFast())) else kitSwap() },
        label = label,
        contentKey = contentKey,
    ) { content(it) }
}

/** 行内出现与消失 (错误文字, 提示行, 展开区): 高度 smooth 展开 + fadeInFast; 退场更快。 */
fun kitRevealIn(): EnterTransition = expandVertically(HxMotion.smooth(IntSize.VisibilityThreshold), expandFrom = Alignment.Top) + fadeIn(HxMotion.fadeIn())
fun kitRevealOut(): ExitTransition = shrinkVertically(HxMotion.smooth(IntSize.VisibilityThreshold), shrinkTowards = Alignment.Top) + fadeOut(HxMotion.fadeOut())

/** 小件出现 (芯片, 菜单 0.9; 角标传 HxMotion.BADGE_SCALE 0.6): 缩放 snappy + fadeInFast, 起点 origin, 不从 0 出现。 */
fun kitPopIn(from: Float = HxMotion.POP_SCALE, origin: TransformOrigin = TransformOrigin.Center): EnterTransition =
    scaleIn(HxMotion.snappy(), from, origin) + fadeIn(HxMotion.fadeInFast())
/** 小件收起: 缩到 to + fadeOutFast, 退场比进场快。 */
fun kitPopOut(to: Float = 0.95f, origin: TransformOrigin = TransformOrigin.Center): ExitTransition =
    scaleOut(HxMotion.fadeOutFast(), to, origin) + fadeOut(HxMotion.fadeOutFast())

/** 从下方浮起 (横幅, 浮层里的整块): 8dp 级位移用 smooth, 只在首次进入。 */
fun kitRiseIn(): EnterTransition = slideInVertically(HxMotion.smooth(IntOffset.VisibilityThreshold)) { it / 8 } + fadeIn(HxMotion.fadeIn())
fun kitSinkOut(): ExitTransition = slideOutVertically(HxMotion.smooth(IntOffset.VisibilityThreshold)) { it / 8 } + fadeOut(HxMotion.fadeOut())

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
fun Modifier.kitClickable(enabled: Boolean = true, onLongClick: (() -> Unit)? = null, scale: Float = HxMotion.PRESS_SCALE, onClick: () -> Unit): Modifier = composed {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val still = LocalReduceMotion.current
    val s by animateFloatAsState(if (pressed && enabled && !still) scale else 1f, HxMotion.press(), label = "tap")
    graphicsLayer { scaleX = s; scaleY = s }
        .combinedClickable(source, null, enabled = enabled, onLongClick = onLongClick, onClick = onClick)
}
