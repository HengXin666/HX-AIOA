package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 铃铛数据道 (#574) 的总览: 有告警 / 无告警 / 项目内空态 x 两张差异很大的壁纸 (默认冷暗, 暖亮), 只有深色, 琉璃材质随壁纸变
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"

class BellDataShotTest {
    private fun shot(name: String, body: @androidx.compose.runtime.Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (warm in listOf(false, true)) {
            val scene = appLiuliScene(warm) {
                CompositionLocalProvider(LocalLiuli provides true) {
                    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 48.dp)) { body() }
                }
            }
            var t = 0L
            while (t <= SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val png = scene.render(t * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes
            File(out, "bell-data-$name-${if (warm) "warm" else "cool"}.png").writeBytes(png)
            scene.close()
        }
    }

    @Test fun 有告警() = shot("alerts") { BellDataLane(false) }

    @Test fun 无告警() = shot("quiet") { BellDataLane(true) }

    @Test fun 项目内空态() = shot("project-empty") { BellDataProjectEmpty() }
}
