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

// 手机 412x915 dp, 2 倍出图, 动画走完再截
private const val W = 412
private const val H = 915
private const val NARROW_W = 360
private const val WIDE_W = 720
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"

/**
 * App 主要页面截图 (#230 视觉基线): 假数据, 亮暗两套, 手机宽度。
 * App 页面绑着 ChatModel (AndroidViewModel), 桌面上起不来, 这里用同一批 kit 件按页面代码的排法复刻 (AppPages*.kt),
 * 用来看令牌与主题改动在整页上的效果; 页面结构改了要同步这里。
 */
class AppShotsTest {
    private fun shot(name: String, width: Int = W, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((width * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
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

    @Test fun 总线根_托盘收起() = shot("01-bus-root") { BusRootPage(trayOpen = false) }
    @Test fun 总线根_托盘展开() = shot("02-bus-tray-open") { BusRootPage(trayOpen = true) }
    @Test fun 消息列表_未读镜头() = shot("03-chat-list") { BusRootPage(trayOpen = false, unreadLens = true) }
    @Test fun 群聊() = shot("04-group-chat") { GroupChatPage() }
    @Test fun 资源站() = shot("05-resource-station") { ResourceStationPage() }
    // 窄屏 (360) 与横屏 / 折叠屏宽度 (720): 砖网格按宽度换列数, 不挤字也不拉成两块大砖
    @Test fun 资源站_窄屏() = shot("05-resource-station-360", NARROW_W) { ResourceStationPage() }
    @Test fun 资源站_宽屏() = shot("05-resource-station-720", WIDE_W) { ResourceStationPage() }
    @Test fun 总线根_窄屏() = shot("01-bus-root-360", NARROW_W) { BusRootPage(trayOpen = false) }
    @Test fun 主机详情() = shot("06-host-detail") { HostDetailPage() }
    @Test fun 参与者站() = shot("07-participants") { ParticipantsPageShot() }
    @Test fun 我_设置根() = shot("08-me-root") { MeRootPage() }
}
