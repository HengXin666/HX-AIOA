package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// HX-UI-KT 定稿截图 (#1107): 与 AppShotsTest 同一批页面, 换成 HX-UI-KT 皮 (实色, 无壁纸), 每档品牌色一张, 出到 hxkt/
private const val KW = 412
private const val KH = 915
private const val KSCALE = 2f
private const val KSETTLE_MS = 1600L
private const val KFRAME_MS = 100L
private const val KOUT = "build/outputs/roborazzi/hxkt"

class HxKtShotTest {
    private fun shot(name: String, station: Boolean = false, page: @Composable () -> Unit) {
        val out = File(KOUT).apply { mkdirs() }
        for (skin in HxKtSkin.entries) {
            val scene = ImageComposeScene((KW * KSCALE).toInt(), (KH * KSCALE).toInt(), Density(KSCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(KSCALE)) {
                    AioaTheme(Appearance(dark = true, kt = skin)) {
                        WallpaperHost(null) {
                            Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                                if (station) CompositionLocalProvider(LocalLiuli provides true) { page() } else page()
                            }
                        }
                    }
                }
            }
            var t = 0L
            while (t < KSETTLE_MS) { scene.render(t * 1_000_000); t += KFRAME_MS }
            File(out, "${skin.name.lowercase()}-$name.png").writeBytes(scene.render(KSETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun 首页() = shot("01-home") { HomePage() }
    @Test fun 新建() = shot("02-new-sheet") { HomePage(Island.Start) }
    @Test fun 切换项目() = shot("03-switch-tree") { HomePage(HomeState(Island.Switch, project = SHOT_PROJECT)) }
    @Test fun 群聊() = shot("04-group-chat") { GroupChatPage() }
    @Test fun 铃铛() = shot("05-bell-sheet") { HomePage(Island.Bell) }
    @Test fun 我() = shot("08-me-root") { MeRootPage() }

    /** 动效帧: 弹层从左下岛升起, 每 60ms 一帧, 出到 hxkt/motion-<名字>/。 */
    private fun motion(name: String, before: HomeState, after: HomeState, ms: Long) {
        val out = File(KOUT, "motion-$name").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val state: MutableState<HomeState> = mutableStateOf(before)
        val scene = ImageComposeScene((KW * KSCALE).toInt(), (KH * KSCALE).toInt(), Density(KSCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(KSCALE)) {
                AioaTheme(Appearance(dark = true, kt = HxKtSkin.Indigo)) {
                    WallpaperHost(null) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { HomePage(state.value) } }
                }
            }
        }
        var t = 0L
        while (t < KSETTLE_MS) { scene.render(t * 1_000_000); t += KFRAME_MS }
        Snapshot.withMutableSnapshot { state.value = after }
        var f = 0L
        while (f <= ms) {
            File(out, "%03d.png".format(f)).writeBytes(scene.render((t + f) * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
            f += 60L
        }
        scene.close()
    }

    @Test fun 动效_新建弹层() = motion("sheet-open", HomeState(), HomeState(Island.Start), 420)
    @Test fun 动效_切换页签() = motion("switch-tab", HomeState(Island.Switch), HomeState(Island.Switch, tab = WsTab.PLUGINS), 420)
}
