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
import com.hengxin.aioa.ui.settings.DataLookView
import com.hengxin.aioa.ui.settings.DataLooks
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 与 HostProbeShotTest 同一套出图参数: 手机 412x915 dp, 2 倍, 动画走完再截, 出到 build/outputs/roborazzi/app
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"

/**
 * 外观 → 数据图表 (#2478, pages 的 DataLookView): 默认 (荧光 + A), 走势当底 (B), 平线 + Geist; 设置改了整个 App 经 Appearance.hxLook 跟着换,
 * 这里按 App 根上的做法把 look 放进 Appearance, 亮暗各一张。另核存取: 默认不存, 改过的一行串读回相同。
 */
class DataLookShotTest {
    private fun shot(name: String, look: HxLook) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark, hxLook = look)) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                            PageFrame(DataLooks.TITLE, {}) { DataLookView(look, {}, Modifier.padding(horizontal = 4.dp)) }
                        }
                    }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val image = scene.render(SETTLE_MS * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun 数据图表_默认() = shot("set-data-look-a", HxLook())
    @Test fun 数据图表_走势当底() = shot("set-data-look-b", HxLook(stat = StatLayout.Backdrop))
    @Test fun 数据图表_平线Geist() = shot("set-data-look-plain", HxLook(font = HxFontFace.Geist, chart = ChartStyle.Plain, axis = false))

    @Test fun 存取() {
        assertNull(DataLooks.keyOf(HxLook()))
        val look = HxLook(font = HxFontFace.Geist, chart = ChartStyle.Plain, stat = StatLayout.Backdrop, axis = false)
        assertEquals(look, HxLook.decode(DataLooks.keyOf(look)))
    }
}
