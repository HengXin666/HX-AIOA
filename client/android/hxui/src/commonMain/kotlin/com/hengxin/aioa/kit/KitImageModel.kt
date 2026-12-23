// 选图管线规格表, 头像手势表, 裁剪与看图的换算 (#535, docs/design/ui-spec/patterns/image.md 第 1, 2 节); 与 Web kit/image-pick-model.ts, kit/zoom.ts 同表。
// 纯函数, 单测 KitImageModelTest。
package com.hengxin.aioa.kit

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** 选图用途: 头像 / 图标, 壁纸, 消息图片, 原样。 */
enum class KitCrop { Avatar, Screen, Optional, None }

/** multiple 只对 Optional / None 生效。 */
data class KitPickOptions(val crop: KitCrop, val multiple: Boolean = false)

/** Must: 选完必进裁剪; Offer: 预览里可点 "裁剪"; Never: 不裁。 */
enum class KitCropMode { Must, Offer, Never }

/** 输出编码; 不裁的 GIF 原样不动, 不走这里。 */
enum class KitImageFormat(val mime: String, val ext: String) { Webp("image/webp", "webp"), Jpeg("image/jpeg", "jpg") }

/**
 * 一种用途的规格: aspect 是取景宽高比, null 时 screen 为真按屏幕, 否则按原图; edge 是输出长边上限 (头像是定长正方形边长); quality 0..100。
 */
data class KitCropSpec(val mode: KitCropMode, val aspect: Float?, val screen: Boolean, val round: Boolean, val edge: Int, val quality: Int)

val KIT_CROP_SPEC: Map<KitCrop, KitCropSpec> = mapOf(
    KitCrop.Avatar to KitCropSpec(KitCropMode.Must, 1f, screen = false, round = true, edge = 256, quality = 90),
    KitCrop.Screen to KitCropSpec(KitCropMode.Must, null, screen = true, round = false, edge = 2160, quality = 85),
    KitCrop.Optional to KitCropSpec(KitCropMode.Offer, null, screen = false, round = false, edge = 2048, quality = 85),
    KitCrop.None to KitCropSpec(KitCropMode.Never, null, screen = false, round = false, edge = 2048, quality = 85),
)

fun kitCropSpec(crop: KitCrop): KitCropSpec = KIT_CROP_SPEC.getValue(crop)

/** 只有消息图片 (Optional / None) 能多选。 */
fun kitAllowMultiple(o: KitPickOptions): Boolean = o.multiple && kitCropSpec(o.crop).mode != KitCropMode.Must

/** 等比缩到长边不超过 edge; 本来就小的不放大。 */
fun kitFitWithin(w: Int, h: Int, edge: Int): IntSize {
    val k = min(1f, edge.toFloat() / max(max(w, h), 1))
    return IntSize(max(1, (w * k).roundToInt()), max(1, (h * k).roundToInt()))
}

/** 输出尺寸: 头像定长正方形, 其余长边限在 edge 以内。 */
fun kitOutputSize(crop: KitCrop, w: Int, h: Int): IntSize {
    val spec = kitCropSpec(crop)
    return if (crop == KitCrop.Avatar) IntSize(spec.edge, spec.edge) else kitFitWithin(w, h, spec.edge)
}

private val ALPHA_MIMES = setOf("image/png", "image/webp", "image/gif")

/** 输出格式: 头像 WebP (image.md: 安卓 WebP 90); 可能带透明的 (PNG / WebP / GIF) 用 WebP 保留透明, 照片 JPEG; 不裁的 GIF 原样 (null)。 */
fun kitOutputFormat(crop: KitCrop, mime: String): KitImageFormat? {
    if (mime == "image/gif" && kitCropSpec(crop).mode != KitCropMode.Must) return null
    if (crop == KitCrop.Avatar) return KitImageFormat.Webp
    return if (mime in ALPHA_MIMES) KitImageFormat.Webp else KitImageFormat.Jpeg
}

/** 换扩展名: 照输出格式。 */
fun kitRenamed(name: String, ext: String): String = "${name.substringBeforeLast('.').ifEmpty { "image" }}.$ext"

/** 取景宽高比: 定比例的照表, 壁纸按屏幕, 其余按原图。 */
fun kitCropAspect(crop: KitCrop, screen: IntSize, image: IntSize): Float {
    val spec = kitCropSpec(crop)
    return spec.aspect ?: if (spec.screen && screen.height > 0) screen.width.toFloat() / screen.height else image.width.toFloat() / max(1, image.height)
}

/** 消息图片裁剪时可换的比例 (宽 / 高), 第一个 null 表示原图比例。 */
val KIT_FREE_ASPECTS: List<Pair<String, Float?>> = listOf("原比例" to null, "1:1" to 1f, "4:3" to 4f / 3f, "3:4" to 3f / 4f, "16:9" to 16f / 9f)

/** 取景框: 在 box 里留 margin, 按宽高比放到最大。 */
fun kitFrameIn(box: Size, aspect: Float, margin: Float): Size {
    val w = (box.width - margin * 2).coerceAtLeast(1f)
    val h = (box.height - margin * 2).coerceAtLeast(1f)
    return if (w / h > aspect) Size(h * aspect, h) else Size(w, w / aspect)
}

/** 图片要盖满取景框的最小比例。 */
fun kitCoverScale(image: IntSize, frame: Size): Float = max(frame.width / max(1, image.width), frame.height / max(1, image.height))

/** 平移限制: 图 (按 scale 画) 始终盖满取景框; offset 是图中心相对框中心。 */
fun kitClampCover(offset: Offset, image: IntSize, scale: Float, frame: Size): Offset {
    val mx = ((image.width * scale - frame.width) / 2).coerceAtLeast(0f)
    val my = ((image.height * scale - frame.height) / 2).coerceAtLeast(0f)
    return Offset(offset.x.coerceIn(-mx, mx), offset.y.coerceIn(-my, my))
}

/** 取景框在原图坐标里的矩形 (限在图内)。 */
fun kitCropRect(image: IntSize, scale: Float, offset: Offset, frame: Size): IntRect {
    // 先定宽再按框的比例推高: 宽高各自取整与夹取会出 401x400 这种不方的头像
    val ratio = frame.height / frame.width.coerceAtLeast(1f)
    var w = (frame.width / scale).roundToInt().coerceIn(1, image.width)
    var h = (w * ratio).roundToInt().coerceAtLeast(1)
    if (h > image.height) {
        h = image.height
        w = (h / ratio).roundToInt().coerceIn(1, image.width)
    }
    val left = (image.width / 2f - offset.x / scale - w / 2f).roundToInt().coerceIn(0, image.width - w)
    val top = (image.height / 2f - offset.y / scale - h / 2f).roundToInt().coerceIn(0, image.height - h)
    return IntRect(left, top, left + w, top + h)
}

/** 头像手势 (image.md 第 1 节): 点 / 长按 x 能不能改 x 有没有图 → 看大图, 直接更换, 或不响应 (null)。 */
enum class KitFaceGesture { Tap, Press }
enum class KitFaceAct { View, Change }

fun kitFaceAction(g: KitFaceGesture, editable: Boolean, hasImage: Boolean): KitFaceAct? = when {
    editable -> if (g == KitFaceGesture.Press || !hasImage) KitFaceAct.Change else KitFaceAct.View
    hasImage -> KitFaceAct.View
    else -> null
}

// 看大图的缩放 (与 Web kit/zoom.ts 同数)
const val KIT_ZOOM_MAX = 5f
const val KIT_ZOOM_DOUBLE = 2.5f
private const val ZOOMED = 1.01f

/** 双击后的倍数: 放大着就复原, 否则放大到 KIT_ZOOM_DOUBLE。 */
fun kitDoubleTapScale(scale: Float): Float = if (scale > ZOOMED) 1f else KIT_ZOOM_DOUBLE

/** 以 focus (相对视口中心) 为不动点从 from 缩放到 to 后的平移量。 */
fun kitZoomAround(offset: Offset, focus: Offset, from: Float, to: Float): Offset = focus - (focus - offset) * (to / from)

/** 放大后能平移的范围: 每边最多拖出放大多出来的一半; 原大时归零。 */
fun kitClampPan(offset: Offset, scale: Float, box: Size): Offset {
    val mx = (box.width * (scale - 1f) / 2f).coerceAtLeast(0f)
    val my = (box.height * (scale - 1f) / 2f).coerceAtLeast(0f)
    return Offset(offset.x.coerceIn(-mx, mx), offset.y.coerceIn(-my, my))
}

/** 没放大时横滑多远翻页: 左滑 (dx 为负) 下一张 1, 右滑上一张 -1, 不够远 0。 */
fun kitSwipeStep(dx: Float, threshold: Float): Int = when {
    dx <= -threshold -> 1
    dx >= threshold -> -1
    else -> 0
}
