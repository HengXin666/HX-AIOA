// HX-UI: Sheet (side = bottom) / Drawer。iOS 26 式浮起的玻璃底部弹层: 弹簧滑入, 下拉或点外面关闭, 壁纸透过材质; 从 dock 岛打开时是琉璃强材质, 从岛的位置升起。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch

private val SHEET_RADIUS = 32.dp
private val SHEET_INSET = 8.dp
private const val DISMISS_FRACTION = 0.25f
private const val DISMISS_VELOCITY = 1200f
// 从岛升起: 起点缩放与下沉距离; 遮罩最深处的透明度
private const val RISE_SCALE = 0.86f
private val RISE_DROP = 24.dp
private const val RISE_SCRIM = 0.4f

/**
 * 底部弹层。onDismiss 在退场动画结束后才调, 调用方把 open 置假即可。
 * 内容自己负责内边距; 导航栏安全区由弹层处理, 内容不要再加 navigationBarsPadding。
 * rise 给岛中心相对屏幕中线的横向偏移 ([islandOffset]) 时是岛弹层: 强材质, 320ms 从岛升起, 220ms 收回, 减少动画时只淡入淡出。
 */
@Composable
fun Sheet(onDismiss: () -> Unit, modifier: Modifier = Modifier, rise: Dp? = null, content: @Composable ColumnScope.() -> Unit) {
    val scope = rememberCoroutineScope()
    val shown = remember { Animatable(0f) }
    val drag = remember { Animatable(0f) }
    var height by remember { mutableStateOf(1f) }
    var width by remember { mutableStateOf(1f) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    val still = LocalReduceMotion.current
    LaunchedEffect(Unit) {
        if (rise == null) shown.animateTo(1f, Springs.page()) else shown.animateTo(1f, tween(AioaMotion.SHEET_RISE_MS, easing = AioaMotion.emphasizedDecelerate))
    }
    val dismiss: () -> Unit = {
        scope.launch {
            if (rise == null) shown.animateTo(0f, Springs.snappy()) else shown.animateTo(0f, tween(AioaMotion.SHEET_FALL_MS, easing = AioaMotion.emphasizedAccelerate))
            onDismiss()
        }
    }
    val dragState = rememberDraggableState { d -> scope.launch { drag.snapTo((drag.value + d).coerceAtLeast(0f)) } }
    val density = LocalDensity.current
    val risePx = with(density) { (rise ?: 0.dp).toPx() }
    val dropPx = with(density) { RISE_DROP.toPx() }
    Dialog(dismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            val scrim = if (rise != null) Modifier.graphicsLayer { alpha = shown.value }.background(MatColor.shade.copy(alpha = RISE_SCRIM)) else Modifier
            Box(Modifier.fillMaxSize().then(scrim).clickable(remember { MutableInteractionSource() }, null, onClick = dismiss))
            WindowGlass(bounds, if (rise != null) AioaShape.overlay else SHEET_RADIUS)
            val motion = Modifier.graphicsLayer {
                val k = shown.value
                when {
                    rise == null -> translationY = (1f - k) * (height + SHEET_INSET.toPx() * 4) + drag.value
                    still -> { alpha = k; translationY = drag.value }
                    else -> {
                        alpha = k
                        val s = RISE_SCALE + (1f - RISE_SCALE) * k
                        scaleX = s; scaleY = s
                        transformOrigin = TransformOrigin(0.5f + risePx / width, 1f)
                        translationY = (1f - k) * dropPx + drag.value
                    }
                }
            }
            SheetSurface(
                modifier.fillMaxWidth().navigationBarsPadding().padding(SHEET_INSET)
                    .then(motion)
                    .onGloballyPositioned { height = it.size.height.toFloat(); width = it.size.width.toFloat().coerceAtLeast(1f); bounds = it.boundsInRoot() }
                    .draggable(dragState, Orientation.Vertical, onDragStopped = { v ->
                        if (drag.value > height * DISMISS_FRACTION || v > DISMISS_VELOCITY) dismiss() else drag.animateTo(0f, Springs.snappy())
                    }),
                strong = rise != null,
                content = content,
            )
        }
    }
}

/**
 * 弹层的面: 圆角, 底, 把手, 内容。strong 为琉璃强材质 (岛弹层): 圆角 24, 暗色调 0.78 盖住窗口玻璃, 没有壁纸时不透明, 后面的字不透出来。
 * [Sheet] 用它; 截图里不开窗口时也可以直接画。
 */
@Composable
fun SheetSurface(modifier: Modifier = Modifier, strong: Boolean = false, content: @Composable ColumnScope.() -> Unit) {
    val radius = if (strong) AioaShape.overlay else SHEET_RADIUS
    val shape = SquircleShape(radius)
    val wall = LocalWallpaper.current != null
    val tint = Aioa.colors.acrylic
    val skin = when {
        strong -> Modifier.background(if (wall) tint.copy(alpha = LiuliWeight.Strong.alpha) else Liuli.opaque(LiuliWeight.Strong, tint)).border(Dp.Hairline, Liuli.edge, shape)
        wall -> Modifier
        else -> Modifier.background(Aioa.colors.popover)
    }
    Column(modifier.clip(shape).then(skin)) {
        Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 8.dp), contentAlignment = Alignment.Center) {
            Box(Modifier.size(36.dp, 5.dp).clip(SquircleShape(CAPSULE)).background(Aioa.colors.text.copy(alpha = Label.TERTIARY)))
        }
        content()
    }
}
