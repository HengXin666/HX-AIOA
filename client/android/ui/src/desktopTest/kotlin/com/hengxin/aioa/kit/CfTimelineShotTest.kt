package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.settings.SeriesCard
import com.hengxin.aioa.ui.settings.timeline
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import java.util.TimeZone
import kotlin.test.Test

private const val W = 412
private const val H = 1180
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/cf"
// 按住读数停在第 5 格 (04:00): 大数字, 浮标, 纵轴同时可见
private const val PIN = 4

/**
 * CF 额度 → 按时段的走势卡 (pages 的 SeriesCard, 真件): 读 resources/cf/timeline.json (形状同 Web cf-harness),
 * 有额度 (DO 请求, DO 时长), 没额度 (D1 查询), 存量 (D1 存储) 四张, 走势卡 A / B, 按住读数, 深浅各一张。
 */
class CfTimelineShotTest {
    private val tl = timeline(JSONObject(javaClass.getResource("/cf/timeline.json")!!.readText()).getJSONObject("timeline"))!!
    private val labels = listOf("DO 请求", "DO 时长", "D1 查询", "D1 存储")

    private fun shot(name: String, stat: StatLayout, pin: Int?) {
        TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"))
        val out = File(OUT).apply { mkdirs() }
        val cards = labels.mapNotNull { k -> tl.series.firstOrNull { it.label == k } }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark, hxLook = HxLook(stat = stat))) {
                        StillData(page = true) {
                            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                cards.forEach { SeriesCard(it, tl, pin) }
                            }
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

    @Test fun 按时段_走势卡A() = shot("cf-series-a", StatLayout.Stacked, null)
    @Test fun 按时段_走势卡B() = shot("cf-series-b", StatLayout.Backdrop, null)
    @Test fun 按时段_按住读数() = shot("cf-series-scrub", StatLayout.Stacked, PIN)
}
