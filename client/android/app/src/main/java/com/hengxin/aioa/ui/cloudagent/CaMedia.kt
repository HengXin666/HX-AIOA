package com.hengxin.aioa.ui.cloudagent

import com.hengxin.aioa.proto.fileSizeText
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
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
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
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.HxUi
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitImage
import com.hengxin.hxui.KitImageViewer
import com.hengxin.hxui.KitMedia
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.pressable
import com.hengxin.aioa.net.Net
import com.hengxin.aioa.ui.chat.FileTransfer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import java.io.File

// 消息里的图片与文件 (对照 Web MessageParts.tsx 的 MediaLink): 图片有地址就拉缩略图 (点开进 KitImageViewer), 文件画成一行卡片;
// Hub 代理地址 (以 / 开头) 带 AIOA 凭据取, 文件点开时下到本机交给系统打开; 代理取不到 (云端 404) 时与没给地址同样说 "云端暂未提供下载"
private const val THUMB_MAX = 240
private const val MEM_ITEMS = 24
private const val MAX_BYTES = 8 * 1024 * 1024
private const val DIR = "att/ca"
private const val DEFAULT_MIME = "application/octet-stream"
private const val MEDIA_GONE = "云端暂未提供下载"
private val UNSAFE = Regex("[\\\\/:*?\"<>|]")

/** 相对地址 (Hub 代理) 拼上服务端并带令牌; 同源的绝对地址也带, 别处的不带。 */
internal object CaMediaLoader {
    private val mem = LruCache<String, ImageBitmap>(MEM_ITEMS)
    private val miss = mutableSetOf<String>()

    fun cached(url: String): ImageBitmap? = mem.get(url)

    fun hub(url: String) = url.startsWith("/") && !url.startsWith("//")

    fun absolute(context: Context, url: String): String? {
        if (url.startsWith("http://") || url.startsWith("https://")) return url
        val base = ConfigStore.load(context)?.server ?: return null
        return runCatching { base.toHttpUrl().resolve(url)?.toString() }.getOrNull()
    }

    private fun request(context: Context, url: String): Request? {
        val abs = absolute(context, url) ?: return null
        val config = ConfigStore.load(context)
        val same = config != null && runCatching { abs.toHttpUrl().host == config.server.toHttpUrl().host }.getOrDefault(false)
        return Request.Builder().url(abs).apply { if (same && config != null) header("Authorization", "Bearer ${Auth.bearer(context, config)}") }.build()
    }

    /**
     * 主人自己的网关附件直取 (#1737 P3): Hub 代理地址拆回接入 / 账号 / 引用, 有缓存的管理密钥就直接 GET <base>/api/v1/accounts/{id}/artifacts?ref=;
     * 没有密钥或不是代理地址 null。直取失败由调用方再走 Hub 代理。
     */
    private fun direct(context: Context, url: String): Request? {
        if (!hub(url)) return null
        val u = runCatching { "http://hub.invalid$url".toHttpUrl() }.getOrNull() ?: return null
        val segs = u.pathSegments
        val at = segs.indexOf(CA_GATEWAYS)
        if (at < 0 || segs.getOrNull(at + 2) != "media") return null
        val gateway = segs[at + 1]
        val accountId = u.queryParameter("accountId") ?: return null
        val ref = u.queryParameter("ref") ?: return null
        val key = CaKeys.get(context, gateway)?.takeIf { it.base != null } ?: return null
        val enc = { v: String -> java.net.URLEncoder.encode(v, "UTF-8").replace("+", "%20") }
        return Request.Builder().url("${key.base}/api/v1/accounts/${enc(accountId)}/artifacts?ref=${enc(ref)}").header("Authorization", "Bearer ${key.token}").build()
    }

    // 先直取, 不成再经 Hub 代理; block 回 null 算不成
    private fun <T> fetch(context: Context, url: String, block: (okhttp3.Response) -> T?): T? {
        for (req in listOfNotNull(direct(context, url), request(context, url))) {
            val out = runCatching { Net.client(context).newCall(req).execute().use { res -> if (res.isSuccessful) block(res) else null } }.getOrNull()
            if (out != null) return out
        }
        return null
    }

    suspend fun load(context: Context, url: String): ImageBitmap? {
        if (url in miss) return null
        mem.get(url)?.let { return it }
        return withContext(Dispatchers.IO) {
            val bmp = fetch(context, url) { res ->
                res.body?.bytes()?.takeIf { it.size <= MAX_BYTES }?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
            }
            if (bmp == null) miss.add(url) else mem.put(url, bmp)
            bmp
        }
    }

    /** 下回来的是不是图片: 响应头是 image 类型, 或头没说清但能解码出尺寸。 */
    suspend fun isImage(file: File, type: String): Boolean = type.startsWith("image/") || withContext(Dispatchers.IO) {
        BitmapFactory.Options().apply { inJustDecodeBounds = true }.also { BitmapFactory.decodeFile(file.path, it) }.outWidth > 0
    }

    /** Hub 代理的附件下到本机 (att/ca, 随附件缓存一起清), 返回文件与类型; 取不到为 null。 */
    suspend fun download(context: Context, url: String, name: String?): Pair<File, String>? = withContext(Dispatchers.IO) {
        fetch(context, url) { res ->
            val body = res.body ?: return@fetch null
            val dir = File(context.filesDir, "$DIR/${url.hashCode().toUInt()}").apply { mkdirs() }
            val file = File(dir, (name ?: "附件").replace(UNSAFE, "_"))
            file.outputStream().use { body.byteStream().copyTo(it) }
            file to (body.contentType()?.let { "${it.type}/${it.subtype}" } ?: DEFAULT_MIME)
        }
    }
}

internal fun sizeText(n: Long?): String? = n?.takeIf { it > 0 }?.let(::fileSizeText)

/** 一条消息的附件: 图片缩略 (拉不到退回成一行), 文件卡片。 */
@Composable
internal fun MediaList(media: List<CaMedia>) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    // 代理取不到的 (云端 404 或还没有附件接口), 改成没有地址的说法
    val gone = remember(media) { mutableStateListOf<String>() }
    // 点图片在 App 内看大图 (KitImageViewer, #1090), 分享与用其他应用打开在查看器右上 ⋯
    var viewing by remember(media) { mutableStateOf<Pair<List<CaMedia>, Int>?>(null) }
    val images = media.filter { it.image && it.url != null && it.url !in gone }
    val open = { m: CaMedia ->
        val url = m.url
        when {
            url == null -> Unit
            !CaMediaLoader.hub(url) -> CaMediaLoader.absolute(context, url)?.let { Browser.open(context, it) } ?: Unit
            else -> {
                scope.launch {
                    val got = CaMediaLoader.download(context.applicationContext, url, m.name)
                    // 标成文件但下回来是图片 (响应头 image/* 或能解码) 的, 也进查看器, 不交给别的应用
                    when {
                        got == null -> gone.add(url)
                        CaMediaLoader.isImage(got.first, got.second) -> viewing = listOf(m) to 0
                        else -> FileTransfer.open(context, got.first, m.mime ?: got.second)
                    }
                }
                Unit
            }
        }
    }
    val files = media - images.toSet()
    viewing?.let { (list, at) -> MediaViewer(list, at) { viewing = null } }
    Column {
        images.forEachIndexed { i, m -> Thumb(m, { viewing = images to i }) { gone.add(m.url!!) } }
        if (files.isNotEmpty()) KitRowGroup {
            files.forEachIndexed { i, m ->
                val c = Aioa.colors
                val url = m.url?.takeIf { it !in gone }
                KitRow(
                    m.name ?: if (m.image) "图片" else "文件",
                    listOfNotNull(m.mime, sizeText(m.size), if (url == null) MEDIA_GONE else null).joinToString(" · "),
                    lead = { Icon(if (m.image) "image" else "file", c.textSecondary, 18.dp) },
                    end = url?.let { { Icon("download", c.textSecondary, 16.dp) } },
                    onClick = url?.let { { open(m) } },
                )
            }
        }
    }
}

/** 一条消息里的图左右翻; 位图按需拉, 拉不到写原因。 */
@Composable
private fun MediaViewer(list: List<CaMedia>, start: Int, onClose: () -> Unit) {
    val context = LocalContext.current.applicationContext
    val got = remember(list) { mutableStateMapOf<String, ImageBitmap?>() }
    var at by remember(list) { mutableStateOf(start) }
    LaunchedEffect(at) {
        val url = list.getOrNull(at)?.url ?: return@LaunchedEffect
        if (url !in got) got[url] = CaMediaLoader.load(context, url)
    }
    val images = list.map { m -> m.url.let { u -> KitImage(u?.let { got[it] ?: CaMediaLoader.cached(it) }, m.name.orEmpty(), failed = u == null || (u in got && got[u] == null)) } }
    KitImageViewer(images, start, onClose, onIndex = { at = it }, gone = "图片拉不到")
}

@Composable
private fun Thumb(m: CaMedia, open: (CaMedia) -> Unit, onGone: () -> Unit) {
    val url = m.url!!
    val context = LocalContext.current.applicationContext
    var img by remember(url) { mutableStateOf(CaMediaLoader.cached(url)) }
    var failed by remember(url) { mutableStateOf(false) }
    LaunchedEffect(url) {
        if (img == null) {
            img = CaMediaLoader.load(context, url)
            failed = img == null
            if (failed && CaMediaLoader.hub(url)) onGone()
        }
    }
    val b = img
    if (b != null) Image(
        b, m.name, Modifier.widthIn(max = THUMB_MAX.dp).heightIn(max = THUMB_MAX.dp).clip(RoundedCornerShape(HxUi.Radius.md)).pressable { open(m) },
        contentScale = ContentScale.Fit,
    )
    else KitMedia(url, { open(m) }, alt = m.name ?: if (failed) "拉不到" else null)
}
