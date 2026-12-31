package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.DispatchPauseBlockView
import com.hengxin.aioa.ui.DispatchPausedNoticeView
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 与 PluginsEmptyShotTest 同一套出图参数 (手机 412x915 dp, 2 倍, 铺内置壁纸), 亮暗各一张
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

/** 全局急停 (#2491): 暂停着时总览顶部的提示条与外接令牌页的开关; 没暂停时只有开关; 画法在 App 的 pages/DispatchPauseViews.kt (真页面同一份)。 */
class DispatchPauseShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) = listOf(true, false).forEach { dark ->
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = dark, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                            LiuliPage { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { page() } }
                        }
                    }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 暂停着() = shot("dispatch-pause-on") {
        DispatchPausedNoticeView {}
        DispatchPauseBlockView(true) {}
    }

    @Test fun 没暂停() = shot("dispatch-pause-off") { DispatchPauseBlockView(false) {} }
}
