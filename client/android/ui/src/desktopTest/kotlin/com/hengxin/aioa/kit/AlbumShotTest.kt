package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.groupinfo.ALBUM_BACK
import com.hengxin.aioa.ui.groupinfo.ALBUM_TITLE
import com.hengxin.aioa.ui.groupinfo.AlbumEntryRow
import com.hengxin.aioa.ui.groupinfo.AlbumGrid
import com.hengxin.aioa.ui.groupinfo.AlbumTile
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 与 WorkspaceShotTest 同一套出图参数: 手机 412x915 dp, 2 倍, 只出深色, 铺内置壁纸并按壁纸取色
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

// 假数据: 群里发过 7 张截图, 最后一张太大还没下载 (占位)
private val TILES = (0 until 7).map { AlbumTile("p$it", "截图-${it + 1}.png", if (it == 6) null else samplePhoto(it * 2)) }

/** 群相册 (#691): 渲染 App 的真画法 AlbumView (app/src/pages); 看大图画 KitImageViewerBody (Dialog 窗口画不进场景)。 */
class AlbumShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 网格() = shot("47-album-grid") { KitPage(ALBUM_TITLE, onBack = {}, subtitle = "后端开发") { AlbumGrid(TILES) {} } }
    @Test fun 空() = shot("47-album-empty") { KitPage(ALBUM_TITLE, onBack = {}, subtitle = "后端开发") { AlbumGrid(emptyList()) {} } }

    /** 群信息里的入口行 (App 里在快捷格 查找 / 群文件 / 精选 下面一行), 只给张数。 */
    @Test fun 入口() = shot("47-album-entry") { KitPage("群信息", onBack = {}, subtitle = "后端开发") { AlbumEntryRow(7, Modifier.padding(top = 14.dp)) {} } }

    @Test fun 看大图() = shot("47-album-viewer") {
        KitImageViewerBody(TILES.map { KitImage(it.bitmap, it.name) }, 1, onClose = {}, actions = listOf(KitViewerAction(ALBUM_BACK, "message-square") {}))
    }
}
