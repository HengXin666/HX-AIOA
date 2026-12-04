package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.aioa.kit.Appearance
import com.hengxin.aioa.kit.GlassBackdrop
import com.hengxin.aioa.kit.LocalBackdrop
import com.hengxin.aioa.kit.ConvAvatar
import com.hengxin.aioa.kit.LocalLiuli
import com.hengxin.aioa.kit.LocalMascot
import com.hengxin.aioa.kit.Liuli
import com.hengxin.aioa.kit.Wallpaper
import com.hengxin.aioa.kit.WallpaperFill
import com.hengxin.aioa.kit.WallpaperHost
import com.hengxin.aioa.kit.glassBackdrop
import com.hengxin.aioa.kit.liuliDefaultWallpaper
import com.hengxin.aioa.kit.liuliPalette
import com.hengxin.aioa.kit.liuliSource
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.rememberGlassState

// 画廊的琉璃底: 同 App 根 (MainActivity: 壁纸取色 + WallpaperHost, BusRoot: LocalLiuli), 只做暗色。
// 压暗同 AppShotsTest 的 WALL_DIM; 内置壁纸按手机逻辑分辨率 x2 画
private const val WALL_DIM = 0.35f
private const val WALL_W = 780
private const val WALL_H = 1688
// App 的看板娘头像 drawable-nodpi/ca_avatar_01..12, 路径相对 gallery 模块目录 (run / screenshots 的工作目录)
private const val MASCOTS = 12
private val mascots = HashMap<Int, ImageBitmap?>()

/** 看板娘头像: key (名字) 决定用哪一张, 同 App 的 LocalMascot; 找不到图时为 null (ConvAvatar 退成首字)。 */
fun galleryMascot(key: String): ImageBitmap? {
    val i = key.hashCode().mod(MASCOTS) + 1
    return mascots.getOrPut(i) {
        val f = java.io.File("../app/src/main/res/drawable-nodpi/ca_avatar_%02d.webp".format(i))
        if (f.exists()) org.jetbrains.skia.Image.makeFromEncoded(f.readBytes()).toComposeImageBitmap() else null
    }
}

/** 画廊可选的壁纸: 内置抽象渐变 (App 默认) 与 resources/wall 下的两张照片。 */
enum class Wall(val title: String, val file: String?) {
    LIULI("内置", null),
    NIGHT("夜景", "wall-night"),
    EMBER("暖光", "wall-ember"),
}

private fun wallImage(wall: Wall): ImageBitmap {
    val file = wall.file ?: return liuliDefaultWallpaper(WALL_W, WALL_H)
    val bytes = Thread.currentThread().contextClassLoader.getResourceAsStream("wall/$file.jpg")!!.readBytes()
    return org.jetbrains.skia.Image.makeFromEncoded(bytes).toComposeImageBitmap()
}

@Composable
private fun rememberWall(wall: Wall): ImageBitmap = remember(wall) { wallImage(wall) }

/**
 * 琉璃舞台: 暗色主题 + 按壁纸取色, 壁纸登记为取样源 (LocalBackdrop), LocalLiuli 打开, 下面的 Kit 件都按琉璃画; 头像用看板娘 (LocalMascot), 同 App 根。
 * 画廊整屏与各截图入口都套它, 演示里不再自己拼玻璃。
 */
@Composable
fun LiuliStage(appearance: Appearance = Appearance(), wall: Wall = Wall.LIULI, modifier: Modifier = Modifier.fillMaxSize(), content: @Composable BoxScope.() -> Unit) {
    val image = rememberWall(wall)
    val palette = remember(image) { liuliPalette(liuliSource(image)) }
    AioaTheme(appearance.copy(dark = true, liuli = palette)) {
        WallpaperHost(Wallpaper(image, WALL_DIM, 0.dp)) {
            CompositionLocalProvider(LocalLiuli provides true, LocalMascot provides { k, s -> ConvAvatar(galleryMascot(k), k, size = s) }) { Box(modifier.background(Aioa.colors.page), content = content) }
        }
    }
}

/**
 * 一台手机: 自己铺一层壁纸 (WallpaperFill) 并登记为新的取样源, 同 BusRoot 的做法:
 * 页面内容挂 glassBackdrop(源, CONTENT_LAYER), 浮在上面的岛与弹层传这个源, 才看得见壁纸 + 列表。
 * 在 [LiuliStage] 里用; wall 给别的壁纸时这台手机换底并按它取色。
 */
@Composable
fun LiuliPhone(modifier: Modifier, wall: Wall? = null, content: @Composable BoxScope.(GlassBackdrop) -> Unit) {
    Box(modifier.clip(RoundedCornerShape(Liuli.radius))) {
        if (wall != null) LiuliStage(wall = wall) { content(LocalBackdrop.current!!) } else PhoneBody(content)
    }
}

@Composable
private fun PhoneBody(content: @Composable BoxScope.(GlassBackdrop) -> Unit) {
    val g = rememberGlassState()
    Box(Modifier.fillMaxSize()) {
        WallpaperFill(Modifier.matchParentSize().glassBackdrop(g))
        CompositionLocalProvider(LocalBackdrop provides g) { content(g) }
    }
}
