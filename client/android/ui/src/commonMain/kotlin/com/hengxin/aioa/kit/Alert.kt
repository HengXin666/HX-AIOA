// HX-UI: Dialog / AlertDialog。居中琉璃卡 (layout.css 1850-1859: acrylic x 0.9, 圆角 14, 遮罩 0.36), pop-in 220ms 进场, 120ms 收回; 槽位与 Material AlertDialog 同名, 调用处换 import 即可。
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
import androidx.compose.foundation.shape.RoundedCornerShape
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

private val ALERT_MAX = 400.dp
private val ALERT_PAD = 24.dp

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
    var closing by remember { mutableStateOf(false) }
    val still = LocalReduceMotion.current
    LaunchedEffect(Unit) { if (still) shown.snapTo(1f) else shown.animateTo(1f, islandEnterSpec()) }
    val dismiss: () -> Unit = { scope.launch { closing = true; if (!still) shown.animateTo(0f, islandExitSpec()); onDismissRequest() } }
    val shape = RoundedCornerShape(Liuli.radius)
    Dialog(dismiss, DialogProperties(properties.dismissOnBackPress, properties.dismissOnClickOutside, usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            val outside = if (properties.dismissOnClickOutside) Modifier.clickable(remember { MutableInteractionSource() }, null, onClick = dismiss) else Modifier
            Box(Modifier.fillMaxSize().graphicsLayer { alpha = shown.value.coerceIn(0f, 1f) }.background(MatColor.shade.copy(alpha = Liuli.DIALOG_SCRIM)).then(outside))
            WindowGlass(bounds, shape, LiuliWeight.Dialog)
            val c = Aioa.colors
            Column(
                modifier.padding(horizontal = ALERT_PAD).widthIn(max = ALERT_MAX).fillMaxWidth()
                    .popIn(shown.value, closing, still)
                    .onGloballyPositioned { bounds = it.boundsInRoot() }
                    .clip(shape)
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

/** motion.css liuli-pop-in: 从下 6px 缩 0.96 浮起, 原点居中; 收回下沉 4px 缩 0.985; 减少动画时只有透明度。 */
private fun Modifier.popIn(k: Float, closing: Boolean, still: Boolean): Modifier = graphicsLayer {
    alpha = k.coerceIn(0f, 1f)
    if (still) return@graphicsLayer
    val from = if (closing) LiuliMotion.POP_OUT_SCALE else LiuliMotion.POP_SCALE
    val s = from + (1f - from) * k
    scaleX = s; scaleY = s
    translationY = (1f - k) * (if (closing) LiuliMotion.POP_OUT_DROP else LiuliMotion.POP_DROP).toPx()
}
