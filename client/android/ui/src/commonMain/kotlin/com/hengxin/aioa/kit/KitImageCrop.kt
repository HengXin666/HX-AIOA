// 选图的裁剪页 (#535, KitImagePicker 的一部分, 对齐 HX-UI ImageCropper): 全屏, 取景框按用途 (头像 1:1 圆, 壁纸按屏幕, 消息图可换比例);
// 双指缩放, 拖动, 双击复位, 旋转; 图始终盖满取景框; 只在内存里裁, 交出原图分辨率的那一块, 缩放与压缩由 KitImagePickerState.encode 做。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlin.math.roundToInt

private const val CROP_ZOOM_MAX = 8f
private const val MASK_ALPHA = 0.6f
private val FRAME_MARGIN = 24.dp

private val TITLE = mapOf(KitCrop.Avatar to "裁剪头像", KitCrop.Screen to "裁剪壁纸", KitCrop.Optional to "裁剪图片", KitCrop.None to "裁剪图片")
private val HINT = mapOf(
    KitCrop.Avatar to "拖动与缩放, 圆圈里的就是头像",
    KitCrop.Screen to "拖动与缩放, 框里的部分铺满屏幕",
    KitCrop.Optional to "拖动与缩放选范围, 可换比例",
    KitCrop.None to "拖动与缩放选范围",
)

/** 全屏裁剪对话框; 返回键与 "取消" 都是不裁。 */
@Composable
internal fun KitImageCrop(src: ImageBitmap, crop: KitCrop, aspect: Float, onCancel: () -> Unit, onDone: (ImageBitmap) -> Unit) {
    Dialog(onCancel, DialogProperties(usePlatformDefaultWidth = false)) { KitImageCropBody(src, crop, aspect, onCancel, onDone) }
}

/** 裁剪页的内容 (截图与画廊直接画它)。 */
@Composable
fun KitImageCropBody(src: ImageBitmap, crop: KitCrop, aspect: Float, onCancel: () -> Unit, onDone: (ImageBitmap) -> Unit) {
    val c = Aioa.colors
    val spec = kitCropSpec(crop)
    var bmp by remember(src) { mutableStateOf(src) }
    var ratio by remember { mutableIntStateOf(0) }
    val free = crop == KitCrop.Optional || crop == KitCrop.None
    val img = IntSize(bmp.width, bmp.height)
    val frameAspect = if (free) KIT_FREE_ASPECTS[ratio].second ?: (img.width.toFloat() / img.height) else aspect
    var zoom by remember(bmp, frameAspect) { mutableFloatStateOf(1f) }
    var offset by remember(bmp, frameAspect) { mutableStateOf(Offset.Zero) }
    var box by remember { mutableStateOf(Size.Zero) }
    val margin = with(LocalDensity.current) { FRAME_MARGIN.toPx() }
    val frame = kitFrameIn(box, frameAspect, margin)
    val base = kitCoverScale(img, frame)
    val scale = base * zoom
    Column(Modifier.fillMaxSize().background(c.scrim).safeDrawingPadding()) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(TITLE.getValue(crop), c.text, 17, weight = androidx.compose.ui.text.font.FontWeight.SemiBold)
            Text(HINT.getValue(crop), c.textSecondary, 12)
        }
        Box(
            Modifier.weight(1f).fillMaxWidth()
                .pointerInput(bmp, frame) {
                    detectTransformGestures { centroid, pan, gestureZoom, _ ->
                        val next = (zoom * gestureZoom).coerceIn(1f, CROP_ZOOM_MAX)
                        // 以手指中心为锚点缩放
                        val anchor = centroid - Offset(size.width / 2f, size.height / 2f)
                        val moved = kitZoomAround(offset, anchor, zoom, next) + pan
                        zoom = next
                        offset = kitClampCover(moved, img, base * next, frame)
                    }
                }
                .pointerInput(bmp) { detectTapGestures(onDoubleTap = { zoom = 1f; offset = Offset.Zero }) },
        ) {
            Canvas(Modifier.fillMaxSize()) {
                box = size
                val ctr = center + offset
                val w = img.width * scale
                val h = img.height * scale
                drawImage(
                    bmp,
                    dstOffset = IntOffset((ctr.x - w / 2).roundToInt(), (ctr.y - h / 2).roundToInt()),
                    dstSize = IntSize(w.roundToInt().coerceAtLeast(1), h.roundToInt().coerceAtLeast(1)),
                )
                val hole = Rect(center - Offset(frame.width / 2, frame.height / 2), frame)
                val mask = Path().apply {
                    fillType = PathFillType.EvenOdd
                    addRect(Rect(Offset.Zero, size))
                    if (spec.round) addOval(hole) else addRect(hole)
                }
                drawPath(mask, c.scrim.copy(alpha = MASK_ALPHA))
                val line = Stroke(1.dp.toPx())
                if (spec.round) drawOval(c.text, hole.topLeft, hole.size, style = line) else drawRect(c.text, hole.topLeft, hole.size, style = line)
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            HxButton("取消", onCancel, variant = HxButtonVariant.Ghost)
            Box(Modifier.weight(1f))
            if (free) HxButton(KIT_FREE_ASPECTS[ratio].first, { ratio = (ratio + 1) % KIT_FREE_ASPECTS.size }, variant = HxButtonVariant.Secondary, icon = "square")
            HxButton("旋转", { bmp = bmp.turned() }, variant = HxButtonVariant.Secondary, icon = "rotate-cw")
            HxButton("完成", { onDone(bmp.cut(kitCropRect(img, scale, offset, frame))) }, enabled = box != Size.Zero)
        }
    }
}
