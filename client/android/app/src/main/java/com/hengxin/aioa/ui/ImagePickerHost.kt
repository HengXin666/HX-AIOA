package com.hengxin.aioa.ui

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickMultipleVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import com.hengxin.hxui.KitImageFormat
import com.hengxin.hxui.KitImagePicker
import com.hengxin.hxui.LocalKitImageMenu
import com.hengxin.hxui.KitImageSource
import com.hengxin.hxui.KitPicked
import com.hengxin.hxui.KitSourceImage
import com.hengxin.aioa.kit.LocalKitAvatarMotion
import com.hengxin.aioa.ui.chat.AvatarMotion
import com.hengxin.aioa.ui.chat.Avatars
import com.hengxin.aioa.ui.chat.FileTransfer
import com.hengxin.aioa.ui.chat.Photos
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import com.hengxin.aioa.proto.GifCrop
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File

// KitImagePicker 的安卓那一半 (#535, docs/design/ui-spec/patterns/image.md 第 3 节): 全 App 唯一直接调系统选图的地方 (tools/check-pickers.ts PICKER_FILES)。
// 选图 (照片选择器, 单张或多张) → 读入并按 EXIF 摆正 (Avatars.decode, 长边先降到 2048) → 交给 kit 裁剪; 编码 WebP / JPEG 也在这里。
private const val MAX_ITEMS = 9
private const val GIF = "image/gif"

private class ImagePickerHost(private val context: Context) : KitImageSource {
    var one: ((PickVisualMediaRequest) -> Unit)? = null
    var many: ((PickVisualMediaRequest) -> Unit)? = null
    private var waiting: CompletableDeferred<List<Uri>>? = null

    fun settle(uris: List<Uri>) {
        waiting?.complete(uris)
        waiting = null
    }

    override suspend fun pick(multiple: Boolean): List<KitSourceImage> {
        waiting?.complete(emptyList())
        val done = CompletableDeferred<List<Uri>>()
        waiting = done
        val req = PickVisualMediaRequest(PickVisualMedia.ImageOnly)
        (if (multiple) many else one)?.invoke(req) ?: return emptyList()
        val uris = done.await()
        if (uris.isEmpty()) return emptyList()
        val out = uris.mapNotNull { read(it) }
        if (out.isEmpty()) error("读不了这张图片")
        return out
    }

    private suspend fun read(uri: Uri): KitSourceImage? {
        val bmp = Avatars.decode(context, uri) ?: return null
        val (name, _, mime) = withContext(Dispatchers.IO) { runCatching { FileTransfer.describe(context, uri) }.getOrDefault(Triple("image", -1L, "image/jpeg")) }
        // GIF 不裁时原样发, 留着原文件
        val raw = if (mime == GIF) withContext(Dispatchers.IO) { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } } else null
        return KitSourceImage(bmp.asImageBitmap(), mime, name, raw)
    }

    override suspend fun encode(bitmap: ImageBitmap, format: KitImageFormat, quality: Int): ByteArray = withContext(Dispatchers.Default) {
        @Suppress("DEPRECATION")
        val f = when (format) {
            KitImageFormat.Jpeg -> Bitmap.CompressFormat.JPEG
            KitImageFormat.Webp -> if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) Bitmap.CompressFormat.WEBP_LOSSY else Bitmap.CompressFormat.WEBP
        }
        ByteArrayOutputStream().also { bitmap.asAndroidBitmap().compress(f, quality, it) }.toByteArray()
    }

    // 头像选 GIF 保留动画 (#2194, 同 Web ui.avatar.crop): 矩形在摆正位图上 (长边可能降到 2048), 按 GIF 画布换算后逐帧裁;
    // 压不进上限抛 GifTooLarge, 调用方 toast 原因 (可关掉 保留动画 存静图)
    override suspend fun cropAnimated(raw: ByteArray, rect: IntRect, size: IntSize, edge: Int): ByteArray? = withContext(Dispatchers.Default) {
        val crop = GifCrop.rectOn(raw, rect.left, rect.top, rect.width, rect.height, size.width, size.height) ?: return@withContext null
        GifCrop.crop(raw, crop, edge, GifCrop.MAX_BYTES)
    }
}

/** App 根上挂一次 (MainActivity), 页面用 kit 的 rememberKitImagePicker() 取; 看大图 ⋯ 菜单的默认切面 core:image-share 也挂在这里 (#1090)。 */
@Composable
fun ImagePickerRoot(content: @Composable () -> Unit) {
    val context = LocalContext.current.applicationContext
    val host = remember { ImagePickerHost(context) }
    val one = rememberLauncherForActivityResult(PickVisualMedia()) { host.settle(listOfNotNull(it)) }
    val many = rememberLauncherForActivityResult(PickMultipleVisualMedia(MAX_ITEMS)) { host.settle(it) }
    host.one = { one.launch(it) }
    host.many = { many.launch(it) }
    val share = remember { listOf(imageShareCore(context)) }
    // 动图头像 (#2190): 列表首帧加 GIF 标, KitAvatarEdit 里按 AvatarMotion 解出的帧播
    CompositionLocalProvider(LocalKitImageMenu provides share, LocalKitAvatarMotion provides AvatarMotion) { KitImagePicker(host, content) }
}

/** 选好的图写进附件目录 (与拍照同一处, 7 天后清), 给按 Uri 发文件的老路径用。 */
fun KitPicked.toAttachment(context: Context): Uri {
    val dir = File(context.filesDir, Photos.DIR).apply { mkdirs() }
    val file = File(dir, "${Photos.PREFIX}${System.currentTimeMillis()}_${name}")
    file.writeBytes(bytes)
    return androidx.core.content.FileProvider.getUriForFile(context, "${context.packageName}.files", file)
}
