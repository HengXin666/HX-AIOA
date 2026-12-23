package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 只出深色, 铺内置壁纸并按壁纸取色
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val WALL_DIM = 0.35f
private const val OUT = "build/outputs/roborazzi/app"

/** 推送引导 (#322): 首次连上弹一次, 完成 / 跳过 / 返回后不再自己弹, 我 → 系统 可再开; 弹层截图。 */
class PushGuideTest {
    @Test
    fun 没看过_首次连上弹出() {
        assertTrue(PushGuideState(seen = false).onOnline().open)
    }

    @Test
    fun 关掉后_再连上不弹() {
        val s = PushGuideState(seen = false).onOnline().close()
        assertEquals(PushGuideState(seen = true, open = false), s)
        assertFalse(s.onOnline().open)
    }

    @Test
    fun 看过的_从我里再开_关掉仍是看过() {
        val s = PushGuideState(seen = true).reopen()
        assertTrue(s.open)
        assertEquals(PushGuideState(seen = true), s.close())
    }

    private fun shot(name: String, notify: Boolean, battery: Boolean, warm: Boolean = false) {
        val wall = if (warm) warmWallpaper((W * SCALE).toInt(), (H * SCALE).toInt()) else liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                            val shape = RoundedCornerShape(Liuli.radius)
                            SheetSurface(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(8.dp).overlayGlass(shape, OverlayTier.sheet)) {
                                PushGuideBody(notify, battery, {}, {}, {}, {})
                            }
                        }
                    }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(OUT).mkdirs()
        File(OUT, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 引导截图_都没开() = shot("60-push-guide", notify = false, battery = false)
    @Test fun 引导截图_通知已开() = shot("61-push-guide-half", notify = true, battery = false)
    // 琉璃随背景: 换一张暖色壁纸, 弹层与行组的着色要跟着变
    @Test fun 引导截图_暖色壁纸() = shot("62-push-guide-warm", notify = false, battery = false, warm = true)
}
