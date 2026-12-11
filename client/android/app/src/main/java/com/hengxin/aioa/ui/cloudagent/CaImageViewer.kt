package com.hengxin.aioa.ui.cloudagent

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.center
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text

// 云 Agent 图片查看器: 点缩略图全屏看原图; 双指缩放, 双击放大 / 复原, 放大后拖动平移, 单击 / 返回键 / 右上关闭退出。
// 组件库与公共组件里没有通用查看器 (网盘预览的是私有件), 先放插件内
private const val ZOOM_MAX = 5f
private const val ZOOM_DOUBLE = 2.5f
private const val ZOOMED = 1.01f

/** 双击后的倍数: 放大着就复原, 否则放大到 ZOOM_DOUBLE。 */
internal fun doubleTapScale(scale: Float): Float = if (scale > ZOOMED) 1f else ZOOM_DOUBLE

/** 放大后能平移的范围: 每边最多拖出放大多出来的一半, 图不会被拖离屏幕; 原大时归零。 */
internal fun clampPan(offset: Offset, scale: Float, box: Size): Offset {
    val mx = (box.width * (scale - 1f) / 2f).coerceAtLeast(0f)
    val my = (box.height * (scale - 1f) / 2f).coerceAtLeast(0f)
    return Offset(offset.x.coerceIn(-mx, mx), offset.y.coerceIn(-my, my))
}

/** 以 focus (相对视口中心) 为不动点从 from 缩放到 to 后的平移量。 */
internal fun zoomAround(offset: Offset, focus: Offset, from: Float, to: Float): Offset = focus - (focus - offset) * (to / from)

@Composable
internal fun CaImageViewer(url: String, name: String?, onClose: () -> Unit, onOpen: () -> Unit) {
    val context = LocalContext.current.applicationContext
    var img by remember(url) { mutableStateOf(CaMediaLoader.cached(url)) }
    var failed by remember(url) { mutableStateOf(false) }
    LaunchedEffect(url) {
        if (img == null) {
            img = CaMediaLoader.load(context, url)
            failed = img == null
        }
    }
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val c = Aioa.colors
        var scale by remember { mutableFloatStateOf(1f) }
        var offset by remember { mutableStateOf(Offset.Zero) }
        var box by remember { mutableStateOf(Size.Zero) }
        Box(
            Modifier.fillMaxSize().background(c.scrim)
                .onSizeChanged { box = Size(it.width.toFloat(), it.height.toFloat()) }
                .pointerInput(Unit) {
                    detectTapGestures(onTap = { onClose() }, onDoubleTap = { p ->
                        val s = doubleTapScale(scale)
                        offset = clampPan(zoomAround(offset, p - box.center, scale, s), s, box)
                        scale = s
                    })
                }
                .pointerInput(Unit) {
                    detectTransformGestures { q, pan, zoom, _ ->
                        val s = (scale * zoom).coerceIn(1f, ZOOM_MAX)
                        offset = clampPan(zoomAround(offset, q - box.center, scale, s) + pan, s, box)
                        scale = s
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            val b = img
            when {
                b != null -> Image(
                    b, name, Modifier.fillMaxSize().graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y),
                    contentScale = ContentScale.Fit,
                )
                failed -> Text("图片拉不到, 可点右上用其他应用打开", c.textSecondary, 13)
                else -> Spinner(28.dp, c.textSecondary)
            }
            Row(Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton(onClick = onOpen, icon = "external-link", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon)
                HxButton(onClick = onClose, icon = "x", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon)
            }
        }
    }
}
