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

// 与 AppShotsInnerTest 同一套出图参数 (手机宽 412 dp, 2 倍, 动画走完再截), 只出深色; 高度按内容给
private const val W = 412
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/feed-proto"

/** 信息流原型 (#663): 价格卡与开源卡点开的样子, 页面排法见 FeedProtoPages.kt。 */
class FeedProtoShotTest {
    private fun shot(name: String, h: Int, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 价格卡() = shot("feed-proto-price", 1290) { PriceProtoShot() }
    @Test fun 开源卡() = shot("feed-proto-oss", 1220) { OssProtoShot() }
}
