// HX-UI: Sheet (side = bottom) / Drawer。iOS 26 式浮起的玻璃底部弹层: 弹簧滑入, 下拉或点外面关闭, 壁纸透过材质; 从 dock 岛打开时是琉璃强材质, 从岛的位置升起。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch

private val SHEET_RADIUS = 32.dp
private val SHEET_INSET = 8.dp
private const val DISMISS_FRACTION = 0.25f
private const val DISMISS_VELOCITY = 1200f
// 岛弹层遮罩最深处的透明度
private const val RISE_SCRIM = 0.4f

/** 岛弹层入场 (motion.css liuli-pop-in: 220ms --ll-ease) 与退场 (liuli-dock-pop-out: 120ms ease-in) 的时间曲线。 */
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
 * rise 给岛中心相对屏幕中线的横向偏移 ([islandOffset]) 时是岛弹层: 琉璃浮层材质, 从岛长出 (220ms) 收回 (120ms), 遮罩淡入 220ms ease; 减少动画时直接出现。
 */
@Composable
fun Sheet(onDismiss: () -> Unit, modifier: Modifier = Modifier, rise: Dp? = null, content: @Composable ColumnScope.() -> Unit) {
    val scope = rememberCoroutineScope()
    val shown = remember { Animatable(0f) }
    val drag = remember { Animatable(0f) }
    var height by remember { mutableStateOf(1f) }
    var closing by remember { mutableStateOf(false) }
    val veil = remember { Animatable(0f) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val still = LocalReduceMotion.current
    LaunchedEffect(Unit) {
        when {
            rise == null -> shown.animateTo(1f, Springs.page())
            still -> { shown.snapTo(1f); veil.snapTo(1f) }
            else -> {
                launch { veil.animateTo(1f, tween(LiuliMotion.DUR_MS, easing = LiuliMotion.cssEase)) }
                shown.animateTo(1f, islandEnterSpec())
            }
        }
    }
    val dismiss: () -> Unit = {
        scope.launch {
            when {
                rise == null -> shown.animateTo(0f, Springs.snappy())
                still -> Unit
                else -> {
                    closing = true
                    launch { veil.animateTo(0f, islandExitSpec()) }
                    shown.animateTo(0f, islandExitSpec())
                }
            }
            onDismiss()
        }
    }
    val dragState = rememberDraggableState { d -> scope.launch { drag.snapTo((drag.value + d).coerceAtLeast(0f)) } }
    Dialog(dismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            val scrim = if (rise != null) Modifier.graphicsLayer { alpha = veil.value }.background(MatColor.shade.copy(alpha = RISE_SCRIM)) else Modifier
            Box(Modifier.fillMaxSize().then(scrim).clickable(remember { MutableInteractionSource() }, null, onClick = dismiss))
            WindowGlass(bounds, if (rise != null) AioaShape.overlay else SHEET_RADIUS)
            val motion = if (rise == null) {
                Modifier.graphicsLayer { translationY = (1f - shown.value) * (height + SHEET_INSET.toPx() * 4) + drag.value }
            } else {
                Modifier.graphicsLayer { translationY = drag.value }.islandRise(shown.value, closing, rise, still)
            }
            SheetSurface(
                modifier.fillMaxWidth().navigationBarsPadding().padding(SHEET_INSET)
                    .then(motion)
                    .onGloballyPositioned { height = it.size.height.toFloat(); bounds = it.boundsInRoot() }
                    .draggable(dragState, Orientation.Vertical, onDragStopped = { v ->
                        if (drag.value > height * DISMISS_FRACTION || v > DISMISS_VELOCITY) dismiss() else drag.animateTo(0f, Springs.snappy())
                    }),
                strong = rise != null,
                windowGlass = true,
                content = content,
            )
        }
    }
}

/**
 * 弹层的面: 圆角, 底, 把手, 内容。strong 为琉璃浮层 (岛弹层, liuli.css §7): acrylic-high 0.94 + blur(28px) saturate(1.8) + 浮层投影, 字色按身后算;
 * windowGlass 为真时 (在 [Sheet] 的窗口里) 模糊已由 WindowGlass 做, 这里只铺叠色。没有壁纸时不透明, 后面的字不透出来。
 * [Sheet] 用它; 截图里不开窗口时也可以直接画。
 */
@Composable
fun SheetSurface(modifier: Modifier = Modifier, strong: Boolean = false, windowGlass: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val radius = if (strong) AioaShape.overlay else SHEET_RADIUS
    val shape = SquircleShape(radius)
    val wall = LocalWallpaper.current != null
    WithLiuli(LiuliRecipes.float, shape, blurBehind = !windowGlass) { skin, engine ->
        val skinned = when {
            engine && (strong || wall) -> skin
            strong -> Modifier.clip(shape).background(Aioa.colors.acrylicHigh.compositeOver(Liuli.base))
            wall -> Modifier.clip(shape)
            else -> Modifier.clip(shape).background(Aioa.colors.popover)
        }
        Column(modifier.then(skinned)) {
            Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 8.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(36.dp, 5.dp).clip(SquircleShape(CAPSULE)).background(Aioa.colors.textTertiary))
            }
            content()
        }
    }
}
