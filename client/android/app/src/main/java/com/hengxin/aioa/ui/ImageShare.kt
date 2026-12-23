package com.hengxin.aioa.ui

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.MimeTypeMap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.core.content.FileProvider
import com.hengxin.aioa.kit.KitImage
import com.hengxin.aioa.kit.KitImageMenuAdvice
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.kitToast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

// 看大图 ⋯ 菜单 (切点 ui.image.menu, #1090) 的默认切面 core:image-share: 分享, 用其他应用打开; 有原文件交原文件, 没有就把看到的图存成 PNG (cache/share, 每次先清)
private const val DIR = "share"
private const val PNG = "image/png"
private const val ANY_IMAGE = "image/*"
private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

fun imageShareCore(context: Context): KitImageMenuAdvice = { img, next ->
    val app = context.applicationContext
    if (img.file == null && img.bitmap == null) next()
    else next() + listOf(
        KitMenuItem("分享", "share-2") { hand(app, img, false) },
        KitMenuItem("用其他应用打开", "external-link") { hand(app, img, true) },
    )
}

private fun hand(context: Context, img: KitImage, view: Boolean) = scope.launch {
    val got = withContext(Dispatchers.IO) { runCatching { uriOf(context, img) }.getOrNull() } ?: return@launch kitToast("这张图还没取到")
    val (uri, mime) = got
    val intent = if (view) Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
    else Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
    intent.clipData = ClipData.newRawUri(img.alt, uri)
    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    val chooser = Intent.createChooser(intent, if (view) "用其他应用打开" else "分享图片").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (runCatching { context.startActivity(chooser) }.isFailure) kitToast("没有能打开它的应用")
}

private fun authority(context: Context) = "${context.packageName}.files"

private fun uriOf(context: Context, img: KitImage): Pair<Uri, String>? {
    img.file?.let(::File)?.takeIf { it.isFile }?.let { f ->
        runCatching { FileProvider.getUriForFile(context, authority(context), f) }.getOrNull()?.let { return it to mimeOf(f) }
    }
    val bmp = img.bitmap ?: return null
    val dir = File(context.cacheDir, DIR).apply { deleteRecursively(); mkdirs() }
    val out = File(dir, "${img.alt.replace(UNSAFE, "_").substringBeforeLast('.').ifEmpty { "图片" }}.png")
    out.outputStream().use { bmp.asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    return FileProvider.getUriForFile(context, authority(context), out) to PNG
}

private val UNSAFE = Regex("[\\\\/:*?\"<>|\\s]")

private fun mimeOf(f: File): String = MimeTypeMap.getSingleton().getMimeTypeFromExtension(f.extension.lowercase())?.takeIf { it.startsWith("image/") } ?: ANY_IMAGE
