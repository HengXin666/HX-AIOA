// 唯一选图入口 (#535, 与 Web kit/image-picker.tsx 同名; 规范 docs/design/ui-spec/patterns/image.md 第 2, 3 节): 选图 → 本地裁剪 (只在内存里) → 压缩, 交出图片; 上传由调用方做。
// 系统选图与编码在 App 的 ui/ImagePickerHost.kt (kit 是 commonMain, 碰不到 ActivityResult), 经 KitImageSource 交进来; 画廊与截图给假实现。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.rotate
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch

/** 系统选来的一张图: 已按 EXIF 摆正; raw 是原文件 (不裁的 GIF 原样发时用)。 */
class KitSourceImage(val bitmap: ImageBitmap, val mime: String, val name: String, val raw: ByteArray? = null)

/** 选好的一张图: 已裁好压好; bytes 交给调用方上传, preview 用来乐观显示。 */
class KitPicked(val bytes: ByteArray, val mime: String, val width: Int, val height: Int, val preview: ImageBitmap, val name: String)

/** 平台那一半: 打开系统选图 (取消给空表, 读不了抛异常, 消息给用户看), 把位图编码成 WebP / JPEG。 */
interface KitImageSource {
    suspend fun pick(multiple: Boolean): List<KitSourceImage>
    suspend fun encode(bitmap: ImageBitmap, format: KitImageFormat, quality: Int): ByteArray
}

internal class KitCropAsk(val src: ImageBitmap, val crop: KitCrop, val aspect: Float, val done: CompletableDeferred<ImageBitmap?>)
internal class KitReview(val items: List<KitPicked>, val done: CompletableDeferred<List<KitPicked>>)

/** 选图的状态机: 空闲 → (裁剪中 | 预览中) → 交出; 同一时刻只有一个对话框。 */
class KitImagePickerState internal constructor(private val host: KitImageSource) {
    internal var ask by mutableStateOf<KitCropAsk?>(null)
    internal var review by mutableStateOf<KitReview?>(null)
    internal var screen = IntSize.Zero

    suspend fun pick(o: KitPickOptions): List<KitPicked> {
        val many = kitAllowMultiple(o)
        val list = host.pick(many).let { if (many) it else it.take(1) }
        if (list.isEmpty()) return emptyList()
        val spec = kitCropSpec(o.crop)
        if (spec.mode == KitCropMode.Must) {
            val s = list.first()
            val cut = cropOne(s.bitmap, o.crop) ?: return emptyList()
            return listOf(encode(KitSourceImage(cut, s.mime, s.name), o.crop))
        }
        val out = list.map { encode(it, o.crop) }
        if (spec.mode != KitCropMode.Offer) return out
        val done = CompletableDeferred<List<KitPicked>>()
        review = KitReview(out, done)
        return try { done.await() } finally { review = null }
    }

    internal suspend fun cropOne(src: ImageBitmap, crop: KitCrop): ImageBitmap? {
        val done = CompletableDeferred<ImageBitmap?>()
        ask = KitCropAsk(src, crop, kitCropAspect(crop, screen, IntSize(src.width, src.height)), done)
        return try { done.await() } finally { ask = null }
    }

    /** 缩到规格尺寸再编码; 不裁的 GIF 原样交出。 */
    internal suspend fun encode(s: KitSourceImage, crop: KitCrop): KitPicked {
        val fmt = kitOutputFormat(crop, s.mime)
        if (fmt == null && s.raw != null) return KitPicked(s.raw, s.mime, s.bitmap.width, s.bitmap.height, s.bitmap, s.name)
        val f = fmt ?: KitImageFormat.Webp
        val size = kitOutputSize(crop, s.bitmap.width, s.bitmap.height)
        val img = s.bitmap.cut(IntRect(0, 0, s.bitmap.width, s.bitmap.height), size)
        return KitPicked(host.encode(img, f, kitCropSpec(crop).quality), f.mime, size.width, size.height, img, kitRenamed(s.name, f.ext))
    }
}

/** 取 rect 那块画到 out 大小的新图上 (裁剪与缩放一步做)。 */
internal fun ImageBitmap.cut(rect: IntRect, out: IntSize = IntSize(rect.width, rect.height)): ImageBitmap {
    if (rect.left == 0 && rect.top == 0 && rect.width == width && rect.height == height && out.width == width && out.height == height) return this
    val dst = ImageBitmap(out.width, out.height)
    Canvas(dst).drawImageRect(this, IntOffset(rect.left, rect.top), IntSize(rect.width, rect.height), IntOffset.Zero, out, Paint().apply { filterQuality = FilterQuality.High })
    return dst
}

/** 顺时针转 90 度。 */
internal fun ImageBitmap.turned(): ImageBitmap {
    val dst = ImageBitmap(height, width)
    Canvas(dst).apply {
        translate(height.toFloat(), 0f)
        rotate(QUARTER)
        drawImage(this@turned, androidx.compose.ui.geometry.Offset.Zero, Paint().apply { filterQuality = FilterQuality.High })
    }
    return dst
}

private const val QUARTER = 90f

val LocalKitImagePicker = staticCompositionLocalOf<KitImagePickerState?> { null }

/** 根上挂一次: App 传 ImagePickerHost 的实现, 画廊传假实现; 裁剪与预览对话框由这里挂出来。 */
@Composable
fun KitImagePicker(host: KitImageSource, content: @Composable () -> Unit) {
    val state = remember(host) { KitImagePickerState(host) }
    CompositionLocalProvider(LocalKitImagePicker provides state) {
        Box(Modifier.onSizeChanged { state.screen = it }, propagateMinConstraints = true) { content() }
        state.ask?.let { a -> KitImageCrop(a.src, a.crop, a.aspect, { a.done.complete(null) }) { a.done.complete(it) } }
        state.review?.let { r -> KitImageReview(state, r) }
    }
}

/** 页面取选图: 调用返回选好的图, 取消给空表; 读不了抛异常 (调用方 toast "没换成: <原因>")。 */
@Composable
fun rememberKitImagePicker(): suspend (KitPickOptions) -> List<KitPicked> {
    val state = LocalKitImagePicker.current
    return remember(state) { { o -> state?.pick(o) ?: error("选图没挂好: 根上缺 KitImagePicker") } }
}

// 消息图片选好后的预览: 默认原样发, 每张可点 "裁剪" 或去掉
@Composable
private fun KitImageReview(state: KitImagePickerState, review: KitReview) {
    val items = remember(review) { mutableStateListOf(*review.items.toTypedArray()) }
    val scope = rememberCoroutineScope()
    KitOverlay({ review.done.complete(emptyList()) }, KitOverlayKind.Sheet) {
        KitImageReviewBody(items, onCrop = { i ->
            scope.launch {
                val cur = items.getOrNull(i) ?: return@launch
                val cut = state.cropOne(cur.preview, KitCrop.Optional) ?: return@launch
                items[i] = state.encode(KitSourceImage(cut, cur.mime, cur.name), KitCrop.Optional)
            }
        }, onDrop = { items.removeAt(it) }, onSend = { review.done.complete(items.toList()) })
    }
}

/** 预览弹层的内容 (截图直接画它)。 */
@Composable
fun KitImageReviewBody(items: List<KitPicked>, onCrop: (Int) -> Unit, onDrop: (Int) -> Unit, onSend: () -> Unit) {
    val c = Aioa.colors
    SheetHeader("发送 ${items.size} 张图片")
    Column(Modifier.padding(horizontal = 16.dp).padding(bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("默认原样发送, 需要时点 \"裁剪\"。", c.textSecondary, 12, maxLines = 2)
        LazyVerticalGrid(GridCells.Fixed(REVIEW_COLS), Modifier.fillMaxWidth().heightIn(max = 320.dp), verticalArrangement = Arrangement.spacedBy(8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(items) { i, it ->
                Box(Modifier.aspectRatio(1f).clip(RoundedCornerShape(AioaShape.control))) {
                    Image(it.preview, it.name, Modifier.fillMaxWidth().aspectRatio(1f), contentScale = ContentScale.Crop)
                    Row(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        HxButton(onClick = { onCrop(i) }, variant = HxButtonVariant.Secondary, size = HxButtonSize.IconSm, icon = "square")
                        HxButton(onClick = { onDrop(i) }, variant = HxButtonVariant.Secondary, size = HxButtonSize.IconSm, icon = "x")
                    }
                }
            }
        }
        HxButton("发送", onSend, Modifier.fillMaxWidth(), enabled = items.isNotEmpty())
    }
}

private const val REVIEW_COLS = 3
