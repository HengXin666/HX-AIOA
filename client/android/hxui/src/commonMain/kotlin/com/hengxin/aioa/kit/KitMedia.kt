package com.hengxin.aioa.kit

import androidx.compose.animation.Crossfade
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp

// 组件库自己不联网: 宿主经 LocalKitImages 给加载器 (App 用 OkHttp 的那一份), 没给或取不到就画成 "查看图片" 一行
fun interface KitImageLoader {
    suspend fun load(url: String): ImageBitmap?
}

val LocalKitImages = staticCompositionLocalOf<KitImageLoader?> { null }

private const val HTTPS = "https://"
private val MEDIA_MAX_H = 420.dp
private val MEDIA_SHAPE = RoundedCornerShape(AioaShape.control)

private sealed interface MediaState {
    data object Loading : MediaState
    data object Failed : MediaState
    data class Ready(val img: ImageBitmap) : MediaState
}

/**
 * 一张图: 只加载 https 地址, 等比铺满宽度, 右下角 "看大图" 标; 点开 KitImageViewer (image.md), [onView] 返回 true 表示宿主已接管;
 * 加载中留与图同宽的骨架, 没有加载器或取不到退回 "图片: 说明" 一行, 点了交给 [onOpen] (内置浏览器)。
 */
@Composable
fun KitMedia(url: String, onOpen: (String) -> Unit, modifier: Modifier = Modifier, alt: String? = null, onView: ((String) -> Boolean)? = null) {
    val loader = LocalKitImages.current
    if (loader == null || !url.startsWith(HTTPS)) return MediaLink(url, onOpen, modifier, alt)
    val state by produceState<MediaState>(MediaState.Loading, url, loader) {
        value = runCatching { loader.load(url) }.getOrNull()?.let { MediaState.Ready(it) } ?: MediaState.Failed
    }
    // 骨架 -> 图 / 拉不到: crossfade fadeIn 180ms, 不缩放 (motion.md 2 图片加载)
    Crossfade(state, modifier, animationSpec = hxSpec(HxMotion.fadeIn()), label = "media") { s ->
        when (s) {
            MediaState.Loading -> KitLoading(Modifier, rows = 1, height = MEDIA_LOADING_H)
            MediaState.Failed -> MediaLink(url, onOpen, Modifier, alt)
            is MediaState.Ready -> MediaImage(s.img, alt, Modifier) { if (onView?.invoke(url) != true) it() }
        }
    }
}

@Composable
private fun MediaImage(img: ImageBitmap, alt: String?, modifier: Modifier, tap: (() -> Unit) -> Unit) {
    val c = Aioa.colors
    var viewing by remember { mutableStateOf(false) }
    Box(modifier.fillMaxWidth().heightIn(max = MEDIA_MAX_H).aspectRatio(img.width.toFloat() / img.height.coerceAtLeast(1)).clip(MEDIA_SHAPE).pressable { tap { viewing = true } }) {
        Image(img, alt, Modifier.fillMaxWidth(), contentScale = ContentScale.Fit)
        Row(
            Modifier.align(Alignment.BottomEnd).padding(8.dp).clip(RoundedCornerShape(AioaShape.tag)).background(c.background.copy(alpha = BADGE_ALPHA)).padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Icon("maximize-2", c.text, 13.dp)
            Text("看大图", c.text, 12)
        }
    }
    if (viewing) KitImageViewer(listOf(KitImage(img, alt.orEmpty())), onClose = { viewing = false })
}

private const val BADGE_ALPHA = 0.85f

private const val MEDIA_LOADING_H = 160

@Composable
private fun MediaLink(url: String, onOpen: (String) -> Unit, modifier: Modifier, alt: String?) {
    val c = Aioa.colors
    Row(modifier.pressable { onOpen(url) }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon("image", c.textSecondary, 16.dp)
        Text(alt?.let { "图片: $it" } ?: "查看图片", c.accent, 13)
    }
}
