package com.hengxin.aioa.ui.drive

import android.graphics.BitmapFactory
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.KitImage
import com.hengxin.aioa.kit.KitImageViewer
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.KitViewerAction
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

// 网盘图片 (#1090): 同一个文件夹里的图在 KitImageViewer 里左右翻, 不进预览页; 底部 保存到手机 / 发到群, ⋯ 里 分享链接 (分享与用其他应用打开由 core:image-share 加)
private const val IMAGE_PX = 2048

private class Got(val file: File?, val bitmap: ImageBitmap?, val error: Boolean)

/** 这个文件夹里能预览的图, 与点的那张的位置。 */
internal fun driveImagesOf(nodes: List<DriveNode>, n: DriveNode): Pair<List<DriveNode>, Int> {
    val list = nodes.filter { !it.dir && previewOf(it) == Preview.IMAGE }
    return list to list.indexOfFirst { it.id == n.id }.coerceAtLeast(0)
}

@Composable
internal fun DriveImageViewer(list: List<DriveNode>, start: Int, onClose: () -> Unit, show: (DriveDialog) -> Unit) {
    val context = LocalContext.current
    val got = remember(list) { mutableStateMapOf<String, Got>() }
    var at by remember(list) { mutableStateOf(start) }
    LaunchedEffect(at) {
        val n = list.getOrNull(at) ?: return@LaunchedEffect
        if (n.id in got) return@LaunchedEffect
        got[n.id] = runCatching { PreviewCache.file(context, n) }.fold(
            { f -> Got(f, withContext(Dispatchers.IO) { runCatching { decode(f) }.getOrNull() }, false) },
            { Got(null, null, true) },
        ).let { if (it.bitmap == null) Got(it.file, null, true) else it }
    }
    val images = list.map { n -> got[n.id].let { g -> KitImage(g?.bitmap, n.name, g?.error == true, g?.file?.path) } }
    val close = { d: DriveDialog -> onClose(); show(d) }
    KitImageViewer(
        images, start, onClose,
        actions = listOf(
            KitViewerAction("保存到手机", "download") { DriveDownloads.save(context, list[it]) },
            KitViewerAction("发到群", "send") { close(DriveDialog.Send(list[it])) },
        ),
        onIndex = { at = it },
        gone = "图片解码失败",
        menu = { listOf(KitMenuItem("分享链接", "link") { close(DriveDialog.Share(list[it])) }) },
    )
}

private fun decode(file: File): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= IMAGE_PX || bounds.outHeight / (sample * 2) >= IMAGE_PX) sample *= 2
    return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
}
