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
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// #230 方案图: 三套方向, 每套 总线根 / 资源站 / 我 / 群聊页头, 亮暗各一。只出图
class ProtoShotsTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File("build/outputs/roborazzi/proto").apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene(824, 1830, Density(2f)) {
                CompositionLocalProvider(LocalDensity provides Density(2f)) {
                    AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < 1600L) { scene.render(t * 1_000_000); t += 100 }
            val image = scene.render(1600L * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun a1() = shot("A-1-bus") { ProtoA_Bus() }
    @Test fun a2() = shot("A-2-res") { ProtoA_Resources() }
    @Test fun a3() = shot("A-3-me") { ProtoA_Me() }
    @Test fun a4() = shot("A-4-chat") { ProtoA_Chat() }
    @Test fun b1() = shot("B-1-bus") { ProtoB_Bus() }
    @Test fun b2() = shot("B-2-res") { ProtoB_Resources() }
    @Test fun b3() = shot("B-3-me") { ProtoB_Me() }
    @Test fun b4() = shot("B-4-chat") { ProtoB_Chat() }
    @Test fun c1() = shot("C-1-bus") { ProtoC_Bus() }
    @Test fun c2() = shot("C-2-res") { ProtoC_Resources() }
    @Test fun c3() = shot("C-3-me") { ProtoC_Me() }
    @Test fun c4() = shot("C-4-chat") { ProtoC_Chat() }
}
