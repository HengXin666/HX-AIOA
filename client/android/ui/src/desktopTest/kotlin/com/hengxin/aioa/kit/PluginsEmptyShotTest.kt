package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 与 AppShotsMarketTest 同一套出图参数 (手机 412x915 dp, 2 倍, 铺内置壁纸), 亮暗各一张
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

/** 我 → 插件 (#925 安卓片): 市场为空, 筛选无结果, 市场取不到; 页面在 App 的 ui/settings/PluginsPage.kt, 复刻在 AppPagesPlugins.kt。 */
class PluginsEmptyShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) = listOf(true, false).forEach { dark ->
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 市场为空() = shot("53-plugins-empty") { PluginsEmptyShot() }
    @Test fun 筛选无结果() = shot("54-plugins-nomatch") { PluginsNoMatchShot() }
    @Test fun 市场取不到() = shot("55-plugins-error") { PluginsErrorShot() }
    @Test fun 详情取不到() = shot("56-plugin-detail-error") { PluginDetailErrorShot() }
    @Test fun 市场源取不到() = shot("57-market-sources-error") { MarketSourcesErrorShot() }
    @Test fun 详情危险操作() = shot("58-plugin-detail-danger") { PluginDetailInstalledShot() }
    @Test fun 详情开发中() = shot("59-plugin-detail-dev") { PluginDetailDevShot() }
    @Test fun 市场源列表亮暗() = shot("60-market-sources") { MarketSourcesShot() }
}
