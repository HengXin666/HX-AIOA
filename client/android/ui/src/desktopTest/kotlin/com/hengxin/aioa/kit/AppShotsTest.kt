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
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 手机 412x915 dp, 2 倍出图, 动画走完再截
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
// 同 App 壁纸默认压暗 35%
private const val WALL_DIM = 0.35f

/**
 * App 主要页面截图 (#230 视觉基线): 假数据, 亮暗两套, 手机宽度。
 * App 页面绑着 ChatModel (AndroidViewModel), 桌面上起不来, 这里用同一批 kit 件按页面代码的排法复刻 (AppPages*.kt),
 * 用来看令牌与主题改动在整页上的效果; 页面结构改了要同步这里。
 */
class AppShotsTest {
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

    /** v9 首页 (#256): 只有深色, 铺内置壁纸, 主色从壁纸取 (同 App MainActivity 的 WallpaperHost + 琉璃取色)。 */
    private fun liuliShot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        val image = scene.render(SETTLE_MS * 1_000_000)
        File(out, "$name-dark.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
        println("琉璃源色 ${palette.source.hex()} 主色 ${palette.primary.hex()}")
    }

    @Test fun 首页() = liuliShot("01-home") { HomePage() }
    @Test fun 首页_新建() = liuliShot("02-new-sheet") { HomePage(Island.Start) }
    @Test fun 首页_切换工作区树() = liuliShot("03-switch-tree") { HomePage(Island.Switch) }
    @Test fun 首页_铃铛弹层() = liuliShot("04-bell-sheet") { HomePage(Island.Bell) }
    @Test fun 首页_进行中展开() = liuliShot("05-activity-expanded") { HomePage(activityOpen = true) }
    @Test fun 群聊() = shot("04-group-chat") { GroupChatPage() }
    @Test fun 资源站() = shot("05-resource-station") { ResourceStationPage() }
    @Test fun 主机详情() = shot("06-host-detail") { HostDetailPage() }
    @Test fun 参与者站() = shot("07-participants") { ParticipantsPageShot() }
    @Test fun 我_设置根() = shot("08-me-root") { MeRootPage() }
}
