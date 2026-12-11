// 看大图 (#535, 与 Web kit/image-viewer.tsx 同名; docs/design/ui-spec/patterns/image.md 第 3 节): 双指缩放, 双击放大或复原, 放大后拖动;
// 多张时左右翻页; 返回键, 点空白, 右上 × 关闭; 动作在底部 (更换, 保存)。头像 (round) 圆形取景, 不缩放。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.center
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

/** 一张图: bitmap 还没取到 (null) 显示加载中, failed 为真显示取不到。 */
data class KitImage(val bitmap: ImageBitmap?, val alt: String, val failed: Boolean = false)

/** 底部动作: 收当前是第几张。 */
data class KitViewerAction(val label: String, val icon: String? = null, val onSelect: (Int) -> Unit)

private const val ROUND_FILL = 0.8f

/** 全屏看图对话框。onIndex 在翻页时告诉调用方, 好按需取下一张。 */
@Composable
fun KitImageViewer(
    images: List<KitImage>,
    index: Int = 0,
    onClose: () -> Unit,
    actions: List<KitViewerAction> = emptyList(),
    onIndex: ((Int) -> Unit)? = null,
    round: Boolean = false,
    gone: String = "图片取不到了",
) {
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) { KitImageViewerBody(images, index, onClose, actions, onIndex, round, gone) }
}

/** 看图的内容 (截图与画廊直接画它)。 */
@Composable
fun KitImageViewerBody(
    images: List<KitImage>,
    index: Int = 0,
    onClose: () -> Unit,
    actions: List<KitViewerAction> = emptyList(),
    onIndex: ((Int) -> Unit)? = null,
    round: Boolean = false,
    gone: String = "图片取不到了",
) {
    val c = Aioa.colors
    var at by remember(index) { mutableIntStateOf(index.coerceIn(0, (images.size - 1).coerceAtLeast(0))) }
    var scale by remember(at) { mutableFloatStateOf(1f) }
    var offset by remember(at) { mutableStateOf(Offset.Zero) }
    var box by remember { mutableStateOf(Size.Zero) }
    val cur = images.getOrNull(at)
    val flip = { step: Int ->
        val next = at + step
        if (next in images.indices) {
            at = next
            onIndex?.invoke(next)
        }
    }
    LaunchedEffect(images.size) { if (at >= images.size && images.isNotEmpty()) at = images.size - 1 }
    Box(
        Modifier.fillMaxSize().background(c.scrim)
            .onSizeChanged { box = Size(it.width.toFloat(), it.height.toFloat()) }
            .pointerInput(round) {
                detectTapGestures(onTap = { onClose() }, onDoubleTap = { p ->
                    if (round) return@detectTapGestures
                    val s = kitDoubleTapScale(scale)
                    offset = kitClampPan(kitZoomAround(offset, p - box.center, scale, s), s, box)
                    scale = s
                })
            }
            .pointerInput(round, at) {
                if (round) return@pointerInput
                detectTransformGestures { q, pan, zoom, _ ->
                    val s = (scale * zoom).coerceIn(1f, KIT_ZOOM_MAX)
                    offset = kitClampPan(kitZoomAround(offset, q - box.center, scale, s) + pan, s, box)
                    scale = s
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val b = cur?.bitmap
        val alt = cur?.alt.orEmpty()
        when {
            b != null && round -> BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                val side = minOf(maxWidth, maxHeight) * ROUND_FILL
                Image(b, alt, Modifier.size(side).clip(CircleShape), contentScale = ContentScale.Crop)
            }
            b != null -> Image(
                b, alt, Modifier.fillMaxSize().graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y),
                contentScale = ContentScale.Fit,
            )
            cur == null || cur.failed -> Text(gone, c.textSecondary, 13)
            else -> Spinner(28.dp, c.textSecondary)
        }
        Box(Modifier.fillMaxSize().safeDrawingPadding()) {
            HxButton(onClick = onClose, modifier = Modifier.align(Alignment.TopEnd).padding(12.dp), icon = "x", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon)
            Row(Modifier.align(Alignment.BottomCenter).padding(16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (images.size > 1) {
                    HxButton(onClick = { flip(-1) }, icon = "chevron-left", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon, enabled = at > 0)
                    Text("${at + 1} / ${images.size}", c.text, 13)
                    HxButton(onClick = { flip(1) }, icon = "chevron-right", variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon, enabled = at < images.size - 1)
                }
                actions.forEach { a -> HxButton(a.label, { a.onSelect(at) }, variant = HxButtonVariant.Secondary, icon = a.icon) }
            }
        }
    }
}
