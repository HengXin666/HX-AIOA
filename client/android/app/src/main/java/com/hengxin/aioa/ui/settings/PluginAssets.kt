package com.hengxin.aioa.ui.settings

import android.content.Context
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.net.ApiCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest

/**
 * 插件图标与截图 (#203): 服务端代理 (要鉴权), 地址里带版本与 sha256, 内容不会变;
 * 内存 + 磁盘各记一份, 拉不到的这次运行内不再试, 调用方用兜底图标。
 */
object PluginAssets {
    private const val DIR = "plugin-assets"
    private const val MEM_ITEMS = 48
    private val mem = LruCache<String, ImageBitmap>(MEM_ITEMS)
    private val miss = mutableSetOf<String>()

    fun cached(url: String): ImageBitmap? = mem.get(url)

    private fun keyOf(url: String): String = MessageDigest.getInstance("SHA-256").digest(url.toByteArray()).joinToString("") { "%02x".format(it) }

    suspend fun load(context: Context, url: String): ImageBitmap? {
        if (url.isEmpty() || url in miss) return null
        mem.get(url)?.let { return it }
        return withContext(Dispatchers.IO) {
            val f = File(File(context.cacheDir, DIR).apply { mkdirs() }, keyOf(url))
            val bytes = if (f.exists()) f.readBytes() else ApiCache.bytes(context, listOf(url.trimStart('/')))?.also { f.writeBytes(it) }
            val bmp = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
            if (bmp == null) { f.delete(); miss.add(url) } else mem.put(url, bmp)
            bmp
        }
    }
}

/** 一张代理图; 还没拉到或拉不到时是 null。 */
@Composable
fun rememberAsset(url: String?): ImageBitmap? {
    val context = LocalContext.current
    var img by remember(url) { mutableStateOf(url?.let { PluginAssets.cached(it) }) }
    LaunchedEffect(url) { if (img == null && url != null) img = PluginAssets.load(context.applicationContext, url) }
    return img
}

private val ICON_BOX = 44.dp
private const val ICON_RATIO = 0.5f
private const val CORNER_RATIO = 0.27f

/** 插件图标: 有图标图片用图片, 拉不到用清单的 lucide 名 (再不行是拼图)。 */
@Composable
fun PluginIcon(name: String, url: String? = null, size: Dp = ICON_BOX) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(size * CORNER_RATIO)
    val img = rememberAsset(url)
    if (img != null) {
        Image(img, null, Modifier.size(size).clip(shape), contentScale = ContentScale.Crop)
        return
    }
    Box(Modifier.size(size).clip(shape).background(c.accent.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
        Icon(name.ifEmpty { PluginApi.DEFAULT_ICON }, c.accent, size * ICON_RATIO)
    }
}
