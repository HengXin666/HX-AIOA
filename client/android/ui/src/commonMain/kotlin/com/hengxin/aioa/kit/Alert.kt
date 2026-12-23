// HX-UI: Dialog / AlertDialog。居中琉璃卡 ([GlassDialog]: layout.css 1850-1859 acrylic x 0.9, 圆角 14, 遮罩 0.36, 进 0.95 -> 1 snappy + fadeIn, 退 -> 0.97 smooth + fadeOut); 槽位与 Material AlertDialog 同名, 调用处换 import 即可。
package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties

private val ALERT_PAD = 24.dp

/**
 * 对话框。关闭时先放退场动画再调 onDismissRequest。containerColor / tonalElevation / shape 等 Material 参数
 * 只为换 import 兼容, 一律忽略: 外观由琉璃材质决定。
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
    GlassDialog(onDismissRequest, modifier, dismissible = properties.dismissOnBackPress, dismissOnClickOutside = properties.dismissOnClickOutside) {
        Column(Modifier.padding(ALERT_PAD), verticalArrangement = Arrangement.spacedBy(12.dp)) {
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
