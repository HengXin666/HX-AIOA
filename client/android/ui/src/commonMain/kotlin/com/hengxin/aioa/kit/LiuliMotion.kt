// HX-UI: 动效。琉璃的缓动, 时长与关键帧 (qqnt-liuli-theme assets/motion.css, renderer/motion.js, renderer/pin-groups.js; dsh-liuli-ui-enhance liuli-css.ts), 减少动画时直接落到终态。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp

/** 琉璃的动效令牌。每个值后面写了出处。 */
object LiuliMotion {
    // motion.css --ll-ease / --ll-ease-spring / --ll-dur-fast / --ll-dur
    val ease = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    val spring = CubicBezierEasing(0.3f, 1.35f, 0.45f, 1f)
    // CSS 关键字 ease 与 ease-in
    val cssEase = CubicBezierEasing(0.25f, 0.1f, 0.25f, 1f)
    val cssEaseIn = CubicBezierEasing(0.42f, 0f, 1f, 1f)
    // pin-groups.js TOGGLE_EASE, 展开收起
    val toggle = CubicBezierEasing(0.2f, 0.8f, 0.2f, 1f)
    // index.js 主题切换 0.5s cubic-bezier(0.4,0,0.2,1)
    val palette = CubicBezierEasing(0.4f, 0f, 0.2f, 1f)
    const val FAST_MS = 140
    const val DUR_MS = 220
    // motion.css liuli-pop-in: 弹层入场 220ms, 从下 6px 缩 0.96
    const val POP_MS = DUR_MS
    const val POP_SCALE = 0.96f
    val POP_DROP = 6.dp
    // DockShellFrame.module.css liuli-dock-pop-out: 120ms ease-in, 下沉 4px 缩 0.985
    const val POP_OUT_MS = 120
    const val POP_OUT_SCALE = 0.985f
    val POP_OUT_DROP = 4.dp
    // motion.css liuli-tool-in: 260ms spring, 下 6px 缩 0.85, 每项晚 20ms, 最多 140ms
    const val TOOL_MS = 260
    const val TOOL_SCALE = 0.85f
    const val TOOL_STEP_MS = 20
    const val TOOL_MAX_MS = 140
    // renderer/motion.js enterMessages: 260ms, 下 10px 缩 0.98, 每条晚 18ms, 最多 144ms
    const val CASCADE_MS = 260
    const val CASCADE_SCALE = 0.98f
    val CASCADE_DROP = 10.dp
    const val CASCADE_STEP_MS = 18
    const val CASCADE_MAX_MS = 144
    // liuli-css.ts liuli-treeitem-rise: 0.45s, 下 16px
    const val RISE_MS = 450
    val RISE_DROP = 16.dp
    // pin-groups.js TOGGLE_MS 与 pin-groups.css 箭头
    const val TOGGLE_MS = 180
    // motion.css §5 列表项底色 160ms ease; lists.css 头像 hover 放大 1.06 / 220ms
    const val ROW_MS = 160
    const val AVATAR_SCALE = 1.06f
    // motion.css §3 按压: 按下 80ms 缩到 0.9, 松开 180ms spring
    const val PRESS_IN_MS = 80
    const val PRESS_OUT_MS = 180
    const val PRESS_SCALE = 0.9f
    // motion.css §6 liuli-tab-bounce: 320ms spring, 0.8 -> 1.08 (60%) -> 1
    const val BOUNCE_MS = 320
    const val PALETTE_MS = 500
}

/** 减少动画时用 snap, 否则用给的规格。 */
@Composable
fun <T> liuliSpec(spec: FiniteAnimationSpec<T>): FiniteAnimationSpec<T> = if (LocalReduceMotion.current) snap() else spec

/** 展开收起 (高度 + 内容透明度, pin-groups.js)。 */
@Composable
fun <T> liuliToggle(): FiniteAnimationSpec<T> = liuliSpec(tween(LiuliMotion.TOGGLE_MS, easing = LiuliMotion.toggle))

/** 箭头旋转 (pin-groups.css, 180ms ease)。 */
@Composable
fun liuliTurn(open: Boolean, closedDeg: Float = -90f): Float {
    val turn by animateFloatAsState(if (open) 0f else closedDeg, liuliToggleEase(), label = "turn")
    return turn
}

@Composable
private fun liuliToggleEase(): FiniteAnimationSpec<Float> = liuliSpec(tween(LiuliMotion.TOGGLE_MS, easing = LiuliMotion.ease))

/** 首次出现时 0 到 1 的进度; 减少动画时一开始就是 1。 */
@Composable
private fun liuliReveal(durationMs: Int, delayMs: Int, easing: androidx.compose.animation.core.Easing): Float {
    val still = LocalReduceMotion.current
    val a = remember { Animatable(if (still) 1f else 0f) }
    LaunchedEffect(Unit) { if (!still) a.animateTo(1f, tween(durationMs, delayMillis = delayMs, easing = easing)) }
    return a.value
}

/** 列表级联入场 (renderer/motion.js): 按序号晚 18ms (最多 144), 260ms 从下 10px 缩 0.98 浮入。 */
fun Modifier.liuliCascade(index: Int): Modifier = composed {
    val p = liuliReveal(LiuliMotion.CASCADE_MS, minOf(index * LiuliMotion.CASCADE_STEP_MS, LiuliMotion.CASCADE_MAX_MS), LiuliMotion.ease)
    graphicsLayer {
        alpha = p
        val s = LiuliMotion.CASCADE_SCALE + (1f - LiuliMotion.CASCADE_SCALE) * p
        scaleX = s; scaleY = s
        translationY = (1f - p) * LiuliMotion.CASCADE_DROP.toPx()
    }
}

/** 工具栏错落 (motion.css liuli-tool-in): 每项晚 20ms (最多 140), 260ms spring 从下 6px 缩 0.85 弹出。 */
fun Modifier.liuliToolIn(index: Int): Modifier = composed {
    val p = liuliReveal(LiuliMotion.TOOL_MS, minOf(index * LiuliMotion.TOOL_STEP_MS, LiuliMotion.TOOL_MAX_MS), LiuliMotion.spring)
    graphicsLayer {
        alpha = p.coerceIn(0f, 1f)
        val s = LiuliMotion.TOOL_SCALE + (1f - LiuliMotion.TOOL_SCALE) * p
        scaleX = s; scaleY = s
        translationY = (1f - p) * LiuliMotion.POP_DROP.toPx()
    }
}

/** 树项入场 (liuli-css.ts liuli-treeitem-rise): 450ms 从下 16px 浮上来。 */
fun Modifier.liuliRise(): Modifier = composed {
    val p = liuliReveal(LiuliMotion.RISE_MS, 0, LiuliMotion.ease)
    graphicsLayer { alpha = p; translationY = (1f - p) * LiuliMotion.RISE_DROP.toPx() }
}

/** 按压回弹 (motion.css §3): 按下 80ms 缩到 0.9, 松开 180ms spring 回来。 */
fun Modifier.liuliPress(onClick: () -> Unit): Modifier = composed {
    var pressed by remember { mutableStateOf(false) }
    val spec = if (pressed) tween<Float>(LiuliMotion.PRESS_IN_MS, easing = LiuliMotion.cssEase) else tween(LiuliMotion.PRESS_OUT_MS, easing = LiuliMotion.spring)
    val scale by animateFloatAsState(if (pressed) LiuliMotion.PRESS_SCALE else 1f, liuliSpec(spec), label = "press")
    graphicsLayer { scaleX = scale; scaleY = scale }
        .pointerInput(onClick) { detectTapGestures(onPress = { pressed = true; tryAwaitRelease(); pressed = false }, onTap = { onClick() }) }
}

/** 选中图标弹一下 (motion.css liuli-tab-bounce): key 变了就从 0.8 弹到 1.08 再回 1。 */
fun Modifier.liuliBounce(key: Any): Modifier = composed {
    val still = LocalReduceMotion.current
    val a = remember { Animatable(1f) }
    var first by remember { mutableStateOf(true) }
    LaunchedEffect(key) {
        if (first) { first = false; return@LaunchedEffect }
        if (still) return@LaunchedEffect
        a.snapTo(0.8f)
        a.animateTo(1f, keyframes { durationMillis = LiuliMotion.BOUNCE_MS; 1.08f at (LiuliMotion.BOUNCE_MS * 6 / 10) using LiuliMotion.spring })
    }
    graphicsLayer { scaleX = a.value; scaleY = a.value }
}
