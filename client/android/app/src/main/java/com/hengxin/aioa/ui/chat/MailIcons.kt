package com.hengxin.aioa.ui.chat

import android.content.Context
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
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
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.hxui.Icons
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.proto.SenderLook
import com.hengxin.aioa.kit.brandOf
import com.hengxin.hxui.liuli
import com.hengxin.aioa.net.ApiCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/** 发件方网站图标: 服务端按主域名代理; 本地内存 + 磁盘缓存, 没有图标的也记下 (1 天后再试)。 */
object MailIcons {
    private const val DIR = "mail-icons"
    private const val PATH = ApiPaths.PATH_MAIL_ICON_ROOT
    private const val MEM_ITEMS = 96
    private const val HIT_TTL_MS = 7L * 86_400_000
    private const val MISS_TTL_MS = 86_400_000L
    private const val MISS_EXT = ".none"
    private val mem = LruCache<String, ImageBitmap>(MEM_ITEMS)
    private val miss = mutableSetOf<String>()

    fun cached(site: String): ImageBitmap? = mem.get(site)

    suspend fun load(context: Context, site: String): ImageBitmap? {
        if (site.isEmpty() || site in miss) return null
        mem.get(site)?.let { return it }
        return withContext(Dispatchers.IO) {
            val dir = File(context.cacheDir, DIR).apply { mkdirs() }
            val f = File(dir, "$site.png")
            val none = File(dir, site + MISS_EXT)
            val now = System.currentTimeMillis()
            if (none.exists() && now - none.lastModified() < MISS_TTL_MS) return@withContext null.also { miss.add(site) }
            val bytes = if (f.exists() && now - f.lastModified() < HIT_TTL_MS) f.readBytes()
            else ApiCache.bytes(context, listOf(PATH, site))?.also { f.writeBytes(it); none.delete() }
            val bmp = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }?.asImageBitmap()
            if (bmp == null) { none.writeText(""); miss.add(site) } else mem.put(site, bmp)
            bmp
        }
    }
}

/**
 * 发件人头像, 不画首字或通用图标占位: 有网站图标画图标 (琉璃底), 认得出 Agent 品牌画品牌头像, 都没有画邮件图形 (#859, 切点 ui.sender.face 的 [SenderLook])。
 * fill: 图标铺满圆角方块 (信息流卡片用, 小尺寸下底边很显眼)。
 */
@Composable
fun MailAvatar(addr: String, label: String, size: Dp, modifier: Modifier = Modifier, fill: Boolean = false) {
    val context = LocalContext.current
    val site = remember(addr) { MailAddr.site(addr) }
    var img by remember(site) { mutableStateOf(MailIcons.cached(site)) }
    LaunchedEffect(site) { if (img == null) img = MailIcons.load(context.applicationContext, site) }
    val shape = if (fill) RoundedCornerShape(size * FILL_RADIUS) else CircleShape
    val icon = img
    val brand = remember(label, addr) { brandOf(label, addr) }
    Box(modifier) {
        when {
            icon != null && fill -> Image(icon, label, Modifier.size(size).clip(shape), contentScale = ContentScale.Crop)
            icon != null -> Box(Modifier.size(size).liuli(shape), contentAlignment = Alignment.Center) { Image(icon, label, Modifier.size(size * ICON_RATIO)) }
            brand != null -> BrandAvatar(brand, size)
            else -> KitAvatar(addr.ifEmpty { label }, size, face = lookFace(SenderLook.of(Icons.names::contains, type = SenderLook.EMAIL), null, null))
        }
    }
}

private const val ICON_RATIO = 0.62f
private const val FILL_RADIUS = 0.22f
