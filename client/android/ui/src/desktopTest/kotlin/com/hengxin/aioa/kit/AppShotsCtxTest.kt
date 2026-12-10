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

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 只出深色, 铺内置壁纸并按壁纸取色
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

/** 我 → 外接令牌 (#311): 令牌列表, 过滤器编辑; 群成员 + 接入 Agent (#534 #571): 菜单, 云 Agent 用户触发 / 定时巡群, 本地 Agent 选产品, 等待, 完成; 页面在 App 的 ui/ctx 与 ui/groupinfo, 结构改了同步 AppPagesCtx.kt。 */
class AppShotsCtxTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 外接令牌列表() = shot("40-ctx-tokens") { CtxTokensShot() }
    @Test fun 群成员加号菜单() = shot("41-agent-add-menu") { AgentAddMenuShot() }
    @Test fun 接入云Agent用户触发() = shot("41-agent-connect-cloud") { AgentConnectCloudShot() }
    @Test fun 接入云Agent定时巡群() = shot("41-agent-connect-poll") { AgentConnectPollShot() }
    @Test fun 接入本地Agent选产品() = shot("41-agent-connect-local") { AgentConnectLocalShot() }
    @Test fun 接入等待() = shot("42-agent-connect-wait") { AgentConnectWaitShot() }
    @Test fun 接入完成() = shot("42-agent-connect-done") { AgentConnectDoneShot() }
    @Test fun 外接过滤器() = shot("43-ctx-filter") { CtxFilterShot() }
    @Test fun 外接过滤器规则弹层() = shot("44-ctx-rule-sheet") { CtxRuleSheetShot() }
}
