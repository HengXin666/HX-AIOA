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
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.TrendRange

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 动画走完再截, 出到同一目录 (CI 产物 app-shots)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"

/**
 * 探针样式 v3 (#167) 的手机截图: 主机墙 (全部, 告警筛选), 主机详情 在线告警 (db-main) / 走势定位到磁盘 / 1 小时 / 离线 (nas-home) / 旧版探针 (build-box);
 * 与 AppShotsResTest 同一套出图参数 (412x915 dp, 2 倍, 亮暗各一张), 出到 build/outputs/roborazzi/app; 画法是 app/src/pages 的真页面。
 */
class HostProbeShotTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val image = scene.render(SETTLE_MS * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun 主机墙() = shot("res-15-host-wall") { HostWallShot() }
    @Test fun 主机墙_告警筛选() = shot("res-16-host-wall-alert") { HostWallShot(ALERT_QUERY) }
    @Test fun 主机卡_按磁盘排() = shot("res-22-host-cards-disk") { HostWallShot(DISK_QUERY, cardsOnly = true) }
    @Test fun 主机卡_离线() = shot("res-23-host-cards-offline") { HostWallShot(OFFLINE_QUERY, cardsOnly = true) }
    @Test fun 主机详情_告警() = shot("res-17-host-detail-hot") { HostDetailShot("db-main") }
    @Test fun 主机详情_走势定位磁盘() = shot("res-18-host-trends-disk") { HostDetailShot("db-main", trendsFirst = true, focus = AlertField.DISK) }
    @Test fun 主机详情_走势1小时() = shot("res-19-host-trends-1h") { HostDetailShot("db-main", trendsFirst = true, start = TrendRange.H1) }
    @Test fun 主机详情_离线() = shot("res-20-host-detail-offline") { HostDetailShot("nas-home") }
    @Test fun 主机详情_旧版探针() = shot("res-21-host-detail-old") { HostDetailShot("build-box") }
}
