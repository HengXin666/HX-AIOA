package com.hengxin.aioa.kit

// HX-UI 壁纸底 (Wallpaper): 整个 App 共用的一张底图, 加压暗和模糊; 玻璃件从这里取样。
// 没设壁纸时什么都不做, 页面仍是纯色底。

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import dev.chrisbanes.haze.HazeState

/** 当前壁纸: 图, 压暗 (0..1, 用底色盖), 模糊半径。 */
data class Wallpaper(val image: ImageBitmap, val dim: Float, val blur: Dp)

/** 玻璃取样源; 为 null 表示没有壁纸, 组件回到实色。 */
val LocalBackdrop = staticCompositionLocalOf<HazeState?> { null }
val LocalWallpaper = staticCompositionLocalOf<Wallpaper?> { null }

// 壁纸上的实色面改成半透明, 让底透出来; 浮层 (popover) 保持不透明, 保证菜单和对话框可读
private const val SURFACE_ALPHA = 0.55f
private const val SURFACE_ALT_ALPHA = 0.6f
private const val SIDEBAR_ALPHA = 0.35f

fun AioaTokens.overWallpaper(): AioaTokens = copy(
    colors = colors.copy(
        canvas = Color.Transparent,
        surface = colors.surface.copy(alpha = SURFACE_ALPHA),
        surfaceAlt = colors.surfaceAlt.copy(alpha = SURFACE_ALT_ALPHA),
        sidebar = colors.background.copy(alpha = SIDEBAR_ALPHA),
        popover = colors.popover,
    ),
)

/** 页面底色: 有壁纸时透明。整页容器用它, 不要用 background。 */
val AioaColors.page: Color get() = canvas ?: background

/** App 根: 画壁纸并登记为玻璃取样源, 下面的组件自动换成半透明和玻璃。 */
@Composable
fun WallpaperHost(wallpaper: Wallpaper?, content: @Composable () -> Unit) {
    if (wallpaper == null) { content(); CapsuleHost(); return }
    val state = rememberGlassState()
    val t = Aioa.tokens
    val root = rememberLiuliRoot(wallpaper, t.colors.background)
    Box(Modifier.fillMaxSize().onSizeChanged { root.size = it.toSize() }) {
        Box(Modifier.fillMaxSize().glassBackdrop(state)) { WallpaperLayer(wallpaper, t.colors.background) }
        CompositionLocalProvider(
            LocalBackdrop provides state, LocalWallpaper provides wallpaper, LocalTokens provides t.overWallpaper(),
            LocalLiuliRoot provides root, LocalLiuliBehind provides root.behind,
        ) { content(); CapsuleHost() }
    }
}

/** 需要挡住下层的整块面 (如推开侧栏时的内容层) 用它铺底: 有壁纸画壁纸, 没有画底色。 */
@Composable
fun WallpaperFill(modifier: Modifier = Modifier) {
    val w = LocalWallpaper.current
    if (w == null) Box(modifier.background(Aioa.colors.background)) else Box(modifier) { WallpaperLayer(w, Aioa.colors.background) }
}

/** 琉璃引擎的根: 壁纸取样场按图与压暗缓存 (压暗色是页面底色, 同 [WallpaperLayer])。 */
@Composable
private fun rememberLiuliRoot(w: Wallpaper, base: Color): LiuliRoot = remember(w.image, w.dim, base) { LiuliRoot(LiuliField(w.image, w.dim, base)) }

@Composable
private fun WallpaperLayer(w: Wallpaper, base: Color) {
    Box(Modifier.fillMaxSize().background(base))
    Image(w.image, null, Modifier.fillMaxSize().then(if (w.blur > 0.dp) Modifier.blur(w.blur) else Modifier), contentScale = ContentScale.Crop)
    Box(Modifier.fillMaxSize().background(base.copy(alpha = w.dim)))
}

/** 全屏对话框 (另一个窗口) 里取不到主窗口的玻璃源: 在对话框里再铺一次壁纸并登记新源。 */
@Composable
fun DialogBackdrop(content: @Composable () -> Unit) {
    val w = LocalWallpaper.current
    if (w == null) { Box(Modifier.fillMaxSize().background(Aioa.colors.background)) { content() }; return }
    val state = rememberGlassState()
    val root = rememberLiuliRoot(w, Aioa.colors.background)
    Box(Modifier.fillMaxSize().onSizeChanged { root.size = it.toSize() }) {
        Box(Modifier.fillMaxSize().glassBackdrop(state)) { WallpaperLayer(w, Aioa.colors.background) }
        CompositionLocalProvider(LocalBackdrop provides state, LocalLiuliRoot provides root, LocalLiuliBehind provides root.behind) { content() }
    }
}
