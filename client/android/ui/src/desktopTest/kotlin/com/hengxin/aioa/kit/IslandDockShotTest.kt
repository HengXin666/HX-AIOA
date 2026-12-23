package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

private const val WIDTH = 390
private const val HEIGHT = 260

/** v9 灵动岛 dock (#256): 三块分开的岛压在会话列表上, 列表从岛下透出模糊; 只有深色。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class IslandDockShotTest {
    @Test
    fun 灵动岛_深色() = runDesktopComposeUiTest(WIDTH, HEIGHT) {
        setContent {
            AioaTheme(Appearance(dark = true)) {
                val glass = rememberGlassState()
                Box(Modifier.fillMaxSize().background(Aioa.colors.background)) {
                    // 底色要录进取样源, 否则岛模糊的是透明像素, 只剩 LiuliColor.base 的黑
                    Column(Modifier.fillMaxSize().glassBackdrop(glass).background(Aioa.colors.background)) {
                        listOf("开发群" to "DSH: PR #255 帮忙看下", "运维" to "nas 磁盘 92%", "Claude" to "PR #255 已开, 等你看", "家里" to "[新公告] 周末回来吗").forEach { (t, p) ->
                            KitRow(t, p, status = "12:41", lead = { GlassBox { Text(t.take(1), Aioa.colors.text, 15) } })
                        }
                    }
                    CompositionLocalProvider(LocalBackdrop provides glass) {
                        IslandDock(
                            IslandSpec("circle-plus", "快速开始"), IslandSpec("arrow-left-right", SWITCH_TITLE), IslandSpec("bell", "需要我知道的事", 4),
                            null, {}, Modifier.align(Alignment.BottomCenter),
                        )
                    }
                }
            }
        }
        onRoot().captureRoboImage("build/outputs/roborazzi/island_dock_dark.png")
    }

    @Test
    fun 岛的偏移对称() {
        assertEquals(0f, islandOffset(Island.Switch).value)
        assertEquals(-islandOffset(Island.Start).value, islandOffset(Island.Bell).value)
        assertEquals((IslandSize.main.value + IslandSize.side.value) / 2 + IslandSize.gap.value, islandOffset(Island.Bell).value)
    }
}
