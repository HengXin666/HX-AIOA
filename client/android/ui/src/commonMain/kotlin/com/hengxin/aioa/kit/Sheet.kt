// HX-UI: Sheet (side = bottom) / Drawer。琉璃抽屉: 抽屉档材质 (OverlayTier.sheet, layout.css 1308-1344 blur 40) + 浮层投影 (layout.css 775-838), 圆角 14, 遮罩 0.32, pop-in 浮起 (motion.css 30-48); 下拉或点外面关闭; 从 dock 岛打开时从岛的位置升起。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.flow.first
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch

private val SHEET_INSET = 8.dp
private const val DISMISS_FRACTION = 0.25f
private const val DISMISS_VELOCITY = 1200f
// 退场弹簧的目标比划出点再远一点, 划出时速度还在, 不在屏幕边上慢下来
private const val SHEET_OVERSHOOT = 1.5f

/** 弹层入场 (motion.css liuli-pop-in: 220ms --ll-ease) 与退场 (liuli-dock-pop-out: 120ms ease-in) 的时间曲线。 */
fun islandEnterSpec() = tween<Float>(LiuliMotion.POP_MS, easing = LiuliMotion.ease)
fun islandExitSpec() = tween<Float>(LiuliMotion.POP_OUT_MS, easing = LiuliMotion.cssEaseIn)

/**
 * 从岛长出来: k 是 0 到 1 的进度; 入场从下 6px 缩 0.96, 退场 (closing) 下沉 4px 缩 0.985, 缩放原点在岛上。
 * rise 是岛中心相对中线的偏移 ([islandOffset]); 减少动画时只有透明度。
 */
fun Modifier.islandRise(k: Float, closing: Boolean, rise: Dp, still: Boolean = false): Modifier = graphicsLayer {
    alpha = k
    if (still) return@graphicsLayer
    val from = if (closing) LiuliMotion.POP_OUT_SCALE else LiuliMotion.POP_SCALE
    val drop = if (closing) LiuliMotion.POP_OUT_DROP else LiuliMotion.POP_DROP
    val s = from + (1f - from) * k
    scaleX = s; scaleY = s
    transformOrigin = TransformOrigin(0.5f + rise.toPx() / size.width.coerceAtLeast(1f), 1f)
    translationY = (1f - k) * drop.toPx()
}

/**
 * 底部弹层。onDismiss 在退场动画结束后才调, 调用方把 open 置假即可。
 * 内容自己负责内边距; 导航栏安全区由弹层处理, 内容不要再加 navigationBarsPadding。
 * 琉璃浮层材质, 从下 6px 缩 0.96 浮起 (220ms), 收回是向下 page 弹簧划出 (下滑松手带手势速度), 遮罩 0.32 淡入 220ms ease; 减少动画时直接出现与消失。
 * rise 给岛中心相对屏幕中线的横向偏移 ([islandOffset]) 时缩放原点在岛上, 默认在中线。
 */
@Composable
fun Sheet(onDismiss: () -> Unit, modifier: Modifier = Modifier, rise: Dp = 0.dp, content: @Composable ColumnScope.() -> Unit) {
    val scope = rememberCoroutineScope()
    val shown = remember { Animatable(0f) }
    val drag = remember { Animatable(0f) }
    var height by remember { mutableStateOf(1f) }
    var closing by remember { mutableStateOf(false) }
    val veil = remember { Animatable(0f) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    var screenH by remember { mutableStateOf(0f) }
    var bottomGap by remember { mutableStateOf(0f) }
    val still = LocalReduceMotion.current
    LaunchedEffect(Unit) {
        if (still) { shown.snapTo(1f); veil.snapTo(1f); return@LaunchedEffect }
        launch { veil.animateTo(1f, tween(LiuliMotion.DUR_MS, easing = LiuliMotion.cssEase)) }
        shown.animateTo(1f, islandEnterSpec())
    }
    // 退场 (motion.md 2 Sheet): 向下 page 弹簧划出, 下滑松手时接着手势速度; 遮罩 fadeOut; 划出屏幕就收, 不等弹簧停稳
    val close: (Float) -> Unit = { v ->
        scope.launch {
            if (!still && !closing) {
                closing = true
                launch { veil.animateTo(0f, HxMotion.fadeOut()) }
                val out = height + bottomGap
                val slide = launch { drag.animateTo(out * SHEET_OVERSHOOT, HxMotion.page(), v) }
                snapshotFlow { drag.value >= out }.first { it }
                slide.cancel()
            }
            onDismiss()
        }
    }
    val dismiss: () -> Unit = { close(0f) }
    val dragState = rememberDraggableState { d -> scope.launch { drag.snapTo((drag.value + d).coerceAtLeast(0f)) } }
    Dialog(dismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().onGloballyPositioned { screenH = it.size.height.toFloat() }, contentAlignment = Alignment.BottomCenter) {
            val shape = RoundedCornerShape(Liuli.radius)
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = veil.value }.background(MatColor.shade.copy(alpha = Liuli.SCRIM)).clickable(remember { MutableInteractionSource() }, null, onClick = dismiss))
            WindowGlass(bounds, shape, OverlayTier.sheet)
            SheetSurface(
                modifier.fillMaxWidth().navigationBarsPadding().padding(SHEET_INSET)
                    .graphicsLayer { translationY = drag.value }.islandRise(shown.value, false, rise, still)
                    .onGloballyPositioned { height = it.size.height.toFloat(); bounds = it.boundsInRoot(); bottomGap = (screenH - bounds.bottom).coerceAtLeast(0f) }
                    .draggable(dragState, Orientation.Vertical, onDragStopped = { v ->
                        if (drag.value > height * DISMISS_FRACTION || v > DISMISS_VELOCITY) close(v) else if (still) drag.snapTo(0f) else drag.animateTo(0f, HxMotion.page(), v)
                    }),
                content = content,
            )
        }
    }
}

/**
 * 弹层的面: 圆角 14, 把手, 内容。有壁纸时材质由 [WindowGlass] 画在面下面, 这里透明; 没有壁纸时铺抽屉档的不透明亚克力。
 * [Sheet] 用它; 截图里不开窗口时调用方自己在 modifier 里加 overlayGlass(shape, OverlayTier.sheet)。
 */
@Composable
fun SheetSurface(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(Liuli.radius)
    Column(modifier.overlaySkin(shape, OverlayTier.sheet)) {
        Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 8.dp), contentAlignment = Alignment.Center) {
            Box(Modifier.size(36.dp, 5.dp).clip(SquircleShape(CAPSULE)).background(Aioa.colors.text.copy(alpha = Label.TERTIARY)))
        }
        OverlayContent { content() }
    }
}
