// HX-UI: Dialog / AlertDialog。居中玻璃卡: 弹簧放大进场, 收小淡出; 槽位与 Material AlertDialog 同名, 调用处换 import 即可。
package com.hengxin.aioa.kit

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.launch

private val ALERT_RADIUS = 28.dp
private val ALERT_MAX = 400.dp
private val ALERT_PAD = 24.dp
private const val ALERT_FROM = 0.92f

/**
 * 对话框。关闭时先放退场动画再调 onDismissRequest。containerColor / tonalElevation / shape 等 Material 参数
 * 只为换 import 兼容, 一律忽略: 外观由主题与壁纸决定。
 */
@Composable
fun AlertDialog(
    onDismissRequest: () -> Unit,
    confirmButton: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    dismissButton: (@Composable () -> Unit)? = null,
    icon: (@Composable () -> Unit)? = null,
    title: (@Composable () -> Unit)? = null,
    text: (@Composable () -> Unit)? = null,
    shape: Shape? = null,
    containerColor: Color = Color.Unspecified,
    iconContentColor: Color = Color.Unspecified,
    titleContentColor: Color = Color.Unspecified,
    textContentColor: Color = Color.Unspecified,
    tonalElevation: Dp = 0.dp,
    properties: DialogProperties = DialogProperties(),
) {
    val scope = rememberCoroutineScope()
    val shown = remember { Animatable(0f) }
    var bounds by remember { mutableStateOf(Rect.Zero) }
    LaunchedEffect(Unit) { shown.animateTo(1f, Springs.snappy()) }
    val dismiss: () -> Unit = { scope.launch { shown.animateTo(0f, Springs.snappy()); onDismissRequest() } }
    Dialog(dismiss, DialogProperties(properties.dismissOnBackPress, properties.dismissOnClickOutside, usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val outside = if (properties.dismissOnClickOutside) Modifier.clickable(remember { MutableInteractionSource() }, null, onClick = dismiss) else Modifier
            Box(Modifier.fillMaxSize().then(outside))
            WindowGlass(bounds, ALERT_RADIUS)
            val c = Aioa.colors
            Column(
                modifier.padding(horizontal = ALERT_PAD).widthIn(max = ALERT_MAX).fillMaxWidth()
                    .graphicsLayer {
                        val k = ALERT_FROM + (1f - ALERT_FROM) * shown.value
                        scaleX = k; scaleY = k; alpha = shown.value.coerceIn(0f, 1f)
                    }
                    .onGloballyPositioned { bounds = it.boundsInRoot() }
                    .clip(SquircleShape(ALERT_RADIUS))
                    .then(if (LocalWallpaper.current == null) Modifier.background(c.popover) else Modifier)
                    .clickable(remember { MutableInteractionSource() }, null) {}
                    .padding(ALERT_PAD),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                icon?.let { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { it() } }
                title?.invoke()
                text?.invoke()
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically) {
                    dismissButton?.invoke()
                    confirmButton()
                }
            }
        }
    }
}
