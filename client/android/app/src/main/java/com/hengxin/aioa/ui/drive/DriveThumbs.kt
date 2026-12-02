package com.hengxin.aioa.ui.drive

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File

/**
 * 网盘缩略图: 列表与网格里的小图片进到屏幕上就自动取 (LazyColumn 只画看得见的行)。
 * 三层: 内存 (本次会话, 按字节的 LRU) -> 本机磁盘 (cache/drive-thumb, 缩成 THUMB_PX 的 JPEG, 跨会话保留, 超上限从最旧删)
 * -> 网络 (整份下到预览缓存 PreviewCache, 点开预览时直接用, 不再下第二次)。同时最多 FETCH_MAX 张在下, 不挤占传输。
 */
internal object DriveThumbs {
    // 比预览上限小: 列表里自动下的只取小图, 大图点开时再下
    const val AUTO_MAX = 6L * 1024 * 1024
    private const val THUMB_PX = 256
    private const val JPEG_Q = 82
    private const val DIR = "drive-thumb"
    private const val DISK_MAX = 64L * 1024 * 1024
    private const val KEEP_MS = 30L * 24 * 3600_000
    private const val FETCH_MAX = 3
    private val MEM_BYTES = (Runtime.getRuntime().maxMemory() / 16).toInt().coerceIn(8 * 1024 * 1024, 48 * 1024 * 1024)

    private val mem = object : LruCache<String, ImageBitmap>(MEM_BYTES) {
        override fun sizeOf(key: String, value: ImageBitmap) = value.width * value.height * 4
    }
    private val fetching = Semaphore(FETCH_MAX)
    private val failed = HashSet<String>()

    fun wants(n: DriveNode): Boolean = !n.dir && previewOf(n) == Preview.IMAGE && n.size in 1..AUTO_MAX

    // 同一个 id 改了内容 (大小或修改时间变了) 就是新的一张
    private fun key(n: DriveNode) = "${n.id}-${n.size}-${n.updatedAt}"

    private fun dir(context: Context) = File(context.applicationContext.cacheDir, DIR)

    fun peek(n: DriveNode): ImageBitmap? = mem.get(key(n))

    /** 取缩略图; 不是小图片, 解码失败或下载失败都给 null (失败的本次会话不再重试, 下拉刷新也不重试)。 */
    suspend fun load(context: Context, n: DriveNode): ImageBitmap? {
        if (!wants(n)) return null
        val k = key(n)
        mem.get(k)?.let { return it }
        if (k in failed) return null
        return withContext(Dispatchers.IO) {
            val disk = File(dir(context), "$k.jpg")
            val bmp = disk.takeIf { it.isFile }?.let { f -> f.setLastModified(System.currentTimeMillis()); BitmapFactory.decodeFile(f.path) }
                ?: runCatching { fromSource(context, n, disk) }.getOrNull()
            bmp?.asImageBitmap()?.also { mem.put(k, it) } ?: null.also { synchronized(failed) { failed += k } }
        }
    }

    private suspend fun fromSource(context: Context, n: DriveNode, disk: File): Bitmap? {
        // 预览过的整份文件还在缓存里就直接用, 否则限流下载 (下完也留给预览用)
        val src = PreviewCache.cached(context, n) ?: fetching.withPermit { PreviewCache.file(context, n) }
        val bmp = decodeSmall(src) ?: return null
        runCatching {
            trim(context)
            disk.parentFile?.mkdirs()
            val part = File(disk.path + ".part")
            part.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, JPEG_Q, it) }
            part.renameTo(disk)
        }
        return bmp
    }

    /** 按 2 的幂缩到不小于 THUMB_PX, 再等比缩到短边 THUMB_PX。 */
    private fun decodeSmall(file: File): Bitmap? {
        val b = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, b)
        if (b.outWidth <= 0 || b.outHeight <= 0) return null
        var sample = 1
        while (minOf(b.outWidth, b.outHeight) / (sample * 2) >= THUMB_PX) sample *= 2
        val raw = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        val short = minOf(raw.width, raw.height)
        if (short <= THUMB_PX) return raw
        val f = THUMB_PX.toFloat() / short
        return Bitmap.createScaledBitmap(raw, (raw.width * f).toInt(), (raw.height * f).toInt(), true).also { if (it !== raw) raw.recycle() }
    }

    /** 删 30 天没看过的; 还超上限就从最久没看的删。 */
    fun trim(context: Context, now: Long = System.currentTimeMillis()) {
        val files = dir(context).listFiles().orEmpty().filter { it.isFile }
        files.filter { now - it.lastModified() > KEEP_MS || it.name.endsWith(".part") }.forEach { it.delete() }
        var total = files.filter { it.exists() }.sumOf { it.length() }
        for (f in files.filter { it.exists() }.sortedBy { it.lastModified() }) {
            if (total <= DISK_MAX) break
            total -= f.length()
            f.delete()
        }
    }

    fun clear(context: Context) {
        mem.evictAll()
        synchronized(failed) { failed.clear() }
        dir(context).deleteRecursively()
    }
}

/** 一张缩略图: 有图画图 (裁成方的铺满), 没有或还在取时画 fallback (原来的类型图标)。 */
@Composable
internal fun DriveThumb(n: DriveNode, modifier: Modifier, corner: Dp = 10.dp, fallback: @Composable () -> Unit) {
    if (!DriveThumbs.wants(n)) return fallback()
    val context = LocalContext.current
    val img by produceState(DriveThumbs.peek(n), n.id, n.size, n.updatedAt) { if (value == null) value = DriveThumbs.load(context, n) }
    val bmp = img ?: return fallback()
    Box(modifier.clip(RoundedCornerShape(corner)).background(Aioa.colors.surfaceAlt), contentAlignment = Alignment.Center) {
        Image(bmp, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
    }
}

/** 列表行首的方块大小, 与 Glyph 一致。 */
internal val THUMB_LEAD = 36.dp
