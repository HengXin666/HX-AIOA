package com.hengxin.aioa.ui.cloudagent

import android.content.Context
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HxUi
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitMedia
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.net.Net
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request

// 消息里的图片与文件 (对照 Web Messages.tsx 的 file 块): 图片有地址就拉缩略图, 文件画成一行卡片, 点开交给内置浏览器
private const val THUMB_MAX = 240
private const val MEM_ITEMS = 24
private const val KB = 1024.0
private const val MAX_BYTES = 8 * 1024 * 1024

/** 相对地址 (Hub 代理) 拼上服务端并带令牌; 同源的绝对地址也带, 别处的不带。 */
private object CaMediaLoader {
    private val mem = LruCache<String, ImageBitmap>(MEM_ITEMS)
    private val miss = mutableSetOf<String>()

    fun cached(url: String): ImageBitmap? = mem.get(url)

    fun absolute(context: Context, url: String): String? {
        if (url.startsWith("http://") || url.startsWith("https://")) return url
        val base = ConfigStore.load(context)?.server ?: return null
        return runCatching { base.toHttpUrl().resolve(url)?.toString() }.getOrNull()
    }

    suspend fun load(context: Context, url: String): ImageBitmap? {
        if (url in miss) return null
        mem.get(url)?.let { return it }
        return withContext(Dispatchers.IO) {
            val bmp = runCatching {
                val abs = absolute(context, url) ?: return@runCatching null
                val config = ConfigStore.load(context)
                val same = config != null && runCatching { abs.toHttpUrl().host == config.server.toHttpUrl().host }.getOrDefault(false)
                val req = Request.Builder().url(abs).apply { if (same && config != null) header("Authorization", "Bearer ${Auth.bearer(context, config)}") }.build()
                Net.client(context).newCall(req).execute().use { res ->
                    val bytes = if (res.isSuccessful) res.body?.bytes() else null
                    bytes?.takeIf { it.size <= MAX_BYTES }?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
                }
            }.getOrNull()
            if (bmp == null) miss.add(url) else mem.put(url, bmp)
            bmp
        }
    }
}

internal fun sizeText(n: Long?): String? = n?.takeIf { it > 0 }?.let {
    when {
        it < KB -> "$it B"
        it < KB * KB -> "%.0f KB".format(it / KB)
        else -> "%.1f MB".format(it / KB / KB)
    }
}

/** 一条消息的附件: 图片缩略 (拉不到退回成一行), 文件卡片。 */
@Composable
internal fun MediaList(media: List<CaMedia>) {
    val context = LocalContext.current
    val open = { url: String -> CaMediaLoader.absolute(context, url)?.let { Browser.open(context, it) } ?: Unit }
    val images = media.filter { it.image && it.url != null }
    val files = media - images.toSet()
    Column {
        images.forEach { m -> Thumb(m.url!!, m.name, open) }
        if (files.isNotEmpty()) ListGroup {
            files.forEachIndexed { i, m ->
                val c = Aioa.colors
                HomeRow(
                    m.name ?: if (m.image) "图片" else "文件",
                    listOfNotNull(m.mime, sizeText(m.size), if (m.url == null) "云端暂未提供下载" else null).joinToString(" · "),
                    divider = i > 0,
                    lead = { Icon(if (m.image) "image" else "file", c.textSecondary, 18.dp) },
                    end = m.url?.let { { Icon("download", c.textSecondary, 16.dp) } },
                    onClick = m.url?.let { u -> { open(u) } },
                )
            }
        }
    }
}

@Composable
private fun Thumb(url: String, name: String?, open: (String) -> Unit) {
    val context = LocalContext.current.applicationContext
    var img by remember(url) { mutableStateOf(CaMediaLoader.cached(url)) }
    var failed by remember(url) { mutableStateOf(false) }
    LaunchedEffect(url) { if (img == null) { img = CaMediaLoader.load(context, url); failed = img == null } }
    val b = img
    if (b != null) Image(
        b, name, Modifier.widthIn(max = THUMB_MAX.dp).heightIn(max = THUMB_MAX.dp).clip(RoundedCornerShape(HxUi.Radius.md)).pressable { open(url) },
        contentScale = ContentScale.Fit,
    )
    else KitMedia(url, open, alt = name ?: if (failed) "拉不到" else null)
}
