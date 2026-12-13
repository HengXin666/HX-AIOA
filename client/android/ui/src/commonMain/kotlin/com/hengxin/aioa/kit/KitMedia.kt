package com.hengxin.aioa.kit

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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

/** 一张图: 只加载 https 地址, 等比铺满宽度, 点开交给宿主打开; 加载中留与图同宽的骨架。 */
@Composable
fun KitMedia(url: String, onOpen: (String) -> Unit, modifier: Modifier = Modifier, alt: String? = null) {
    val loader = LocalKitImages.current
    if (loader == null || !url.startsWith(HTTPS)) return MediaLink(url, onOpen, modifier, alt)
    val state by produceState<MediaState>(MediaState.Loading, url, loader) {
        value = runCatching { loader.load(url) }.getOrNull()?.let { MediaState.Ready(it) } ?: MediaState.Failed
    }
    when (val s = state) {
        MediaState.Loading -> KitLoading(modifier, rows = 1, height = MEDIA_LOADING_H)
        MediaState.Failed -> MediaLink(url, onOpen, modifier, alt)
        is MediaState.Ready -> Image(
            s.img,
            alt,
            modifier.fillMaxWidth().heightIn(max = MEDIA_MAX_H).aspectRatio(s.img.width.toFloat() / s.img.height.coerceAtLeast(1)).clip(MEDIA_SHAPE).pressable { onOpen(url) },
            contentScale = ContentScale.Fit,
        )
    }
}

private const val MEDIA_LOADING_H = 160

@Composable
private fun MediaLink(url: String, onOpen: (String) -> Unit, modifier: Modifier, alt: String?) {
    val c = Aioa.colors
    Row(modifier.pressable { onOpen(url) }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon("image", c.textSecondary, 16.dp)
        Text(alt?.let { "图片: $it" } ?: "查看图片", c.accent, 13)
    }
}
