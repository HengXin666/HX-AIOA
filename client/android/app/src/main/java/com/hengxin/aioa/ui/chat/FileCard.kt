package com.hengxin.aioa.ui.chat

import com.hengxin.aioa.kit.kitClickable
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.kit.KitImage
import com.hengxin.aioa.kit.KitImageViewer
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.GlassBox
import com.hengxin.aioa.kit.liuliWash
import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import com.hengxin.aioa.kit.Text as KitText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.FileRef
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

private val SHAPE = RoundedCornerShape(AioaShape.control)
// 小图片自动下载显示; 大图和其他文件点了才下, 省流量也省额度
private const val AUTO_IMAGE_BYTES = 2L * 1024 * 1024
internal const val THUMB_PX = 720
// 看大图的解码边长 (群相册同一条)
internal const val VIEW_PX = 2048
private const val PCT_SCALE = 100
private val EXT_BOX = 36.dp

/** 消息里的附件: 图片显示缩略图, 点开在 App 内看大图 (KitImageViewer, #1090); 其他文件显示名字和大小, 点开下载 (只下一次) 并用系统应用打开。 */
@Composable
fun FileCard(f: FileRef, fg: Color, modifier: Modifier = Modifier) {
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    var local by remember(f.id) { mutableStateOf(FileTransfer.cached(context, f)) }
    var progress by remember(f.id) { mutableStateOf<Float?>(null) }
    var viewing by remember(f.id) { mutableStateOf(false) }
    val fetch: (Boolean) -> Unit = { openAfter ->
        if (progress == null) {
            progress = 0f
            scope.launch {
                FileTransfer.download(context, f) { p -> scope.launch { progress = p } }
                    .onSuccess { local = it; if (openAfter) FileTransfer.open(context, it, f.mime) }
                    .onFailure { kitToast(it.message ?: "下载失败"); viewing = false }
                progress = null
            }
        }
    }
    val click = {
        when {
            f.image -> { viewing = true; if (local == null) fetch(false) }
            else -> local?.let { FileTransfer.open(context, it, f.mime) } ?: fetch(true)
        }
        Unit
    }
    if (viewing) ImageView(f, local) { viewing = false }
    if (f.image) {
        LaunchedEffect(f.id) { if (local == null && f.size <= AUTO_IMAGE_BYTES) fetch(false) }
        val bmp = thumb(local)
        if (bmp != null) {
            Image(bmp, f.name, modifier.widthIn(max = 260.dp).heightIn(max = 320.dp).clip(SHAPE).kitClickable(onClick = click), contentScale = ContentScale.Fit)
            return
        }
    }
    Row(modifier.liuliWash(SHAPE).kitClickable(onClick = click).padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
        GlassBox(EXT_BOX) { KitText(extOf(f.name), fg, 11, weight = FontWeight.Bold) }
        Column(Modifier.padding(start = 10.dp).widthIn(max = 200.dp)) {
            KitText(f.name, fg, 15, maxLines = 2)
            val state = progress?.let { "下载中 ${(it * PCT_SCALE).toInt()}%" } ?: if (local != null) "点击打开" else "点击下载"
            KitText("${FileTransfer.sizeText(f.size)} · $state", fg.copy(alpha = 0.65f), 11, maxLines = Int.MAX_VALUE)
        }
    }
}

/** 图片文件看大图: 下好前转圈, 下好按 VIEW_PX 解码; 原文件路径给 ⋯ 菜单的分享。 */
@Composable
private fun ImageView(f: FileRef, local: File?, onClose: () -> Unit) {
    val got by produceState<Pair<File, ImageBitmap?>?>(null, local) {
        value = local?.let { it to withContext(Dispatchers.IO) { runCatching { decode(it, VIEW_PX) }.getOrNull() } }
    }
    val g = got
    KitImageViewer(listOf(KitImage(g?.second, f.name, failed = g != null && g.second == null, file = local?.path)), onClose = onClose)
}

@Composable
private fun thumb(file: File?): ImageBitmap? {
    val state by produceState<ImageBitmap?>(null, file) {
        value = file?.let { withContext(Dispatchers.IO) { runCatching { decode(it) }.getOrNull() } }
    }
    return state
}

/** 图片的位图 (群相册, #691): 本机有就解码, 没有且 fetch 为真先下载; 按 px 采样, 拿不到返回 null。 */
internal suspend fun imageOf(context: android.content.Context, f: FileRef, px: Int, fetch: Boolean): ImageBitmap? {
    val local = FileTransfer.cached(context, f) ?: if (fetch) FileTransfer.download(context, f) {}.getOrNull() else null
    return local?.let { withContext(Dispatchers.IO) { runCatching { decode(it, px) }.getOrNull() } }
}

/** 小图是否自动下载 (与聊天里的缩略图同一条线)。 */
internal fun autoImage(f: FileRef): Boolean = f.size <= AUTO_IMAGE_BYTES

// 按目标尺寸采样解码, 大图不会撑爆内存
private fun decode(file: File, px: Int = THUMB_PX): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= px || bounds.outHeight / (sample * 2) >= px) sample *= 2
    return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
}

private fun extOf(name: String): String = name.substringAfterLast('.', "").take(4).uppercase().ifEmpty { "FILE" }
