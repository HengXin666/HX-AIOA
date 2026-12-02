// HX-UI: Sheet (side = bottom) / Drawer。iOS 26 式浮起的玻璃底部弹层: 弹簧滑入, 下拉或点外面关闭, 壁纸透过材质。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch

private val SHEET_RADIUS = 32.dp
private val SHEET_INSET = 8.dp
private const val DISMISS_FRACTION = 0.25f
private const val DISMISS_VELOCITY = 1200f


/**
 * 底部弹层。onDismiss 在退场动画结束后才调, 调用方把 open 置假即可。
 * 内容自己负责内边距; 导航栏安全区由弹层处理, 内容不要再加 navigationBarsPadding。
 */
@Composable
fun Sheet(onDismiss: () -> Unit, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val scope = rememberCoroutineScope()
    val shown = remember { Animatable(0f) }
    val drag = remember { Animatable(0f) }
    var height by remember { mutableStateOf(1f) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    LaunchedEffect(Unit) { shown.animateTo(1f, Springs.page()) }
    val dismiss: () -> Unit = {
        scope.launch {
            shown.animateTo(0f, Springs.snappy())
            onDismiss()
        }
    }
    val dragState = rememberDraggableState { d -> scope.launch { drag.snapTo((drag.value + d).coerceAtLeast(0f)) } }
    Dialog(dismiss, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null, onClick = dismiss))
            val offset = { (1f - shown.value) * (height + SHEET_INSET.value * 4) + drag.value }
            WindowGlass(bounds, SHEET_RADIUS)
            Column(
                modifier.fillMaxWidth().navigationBarsPadding().padding(SHEET_INSET)
                    .graphicsLayer { translationY = offset() }
                    .onGloballyPositioned { height = it.size.height.toFloat(); bounds = it.boundsInRoot() }
                    .clip(SquircleShape(SHEET_RADIUS))
                    .then(if (LocalWallpaper.current == null) Modifier.background(Aioa.colors.popover) else Modifier)
                    .draggable(dragState, Orientation.Vertical, onDragStopped = { v ->
                        if (drag.value > height * DISMISS_FRACTION || v > DISMISS_VELOCITY) dismiss() else drag.animateTo(0f, Springs.snappy())
                    }),
            ) {
                Box(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 8.dp), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(36.dp, 5.dp).clip(SquircleShape(CAPSULE)).background(Aioa.colors.text.copy(alpha = Label.TERTIARY)))
                }
                content()
            }
        }
    }
}
