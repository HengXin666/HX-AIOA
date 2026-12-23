package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

private const val WIDTH = 390
private const val HEIGHT = 420

/** 布局 v2 总线台 (layouts-v2.md §3.1): 顶栏, 离线条, 镜头条, 托盘收起 + 台, 明暗各一张。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class BusDeskShotTest {
    @Test
    fun 总线台_明暗() {
        for (dark in listOf(false, true)) {
            runDesktopComposeUiTest(WIDTH, HEIGHT) {
                setContent {
                    AioaTheme(Appearance(dark = dark)) {
                        Box(Modifier.fillMaxSize().background(Aioa.colors.background)) {
                            Column(Modifier.fillMaxWidth()) {
                                BusTopBar("总线", "离线", online = false, onSearch = {})
                                OfflineStrip("离线 · 已缓存到 22:41", {})
                            }
                            Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth()) {
                                LensBar(listOf(BusLens("a", "全部"), BusLens("t", "对话"), BusLens("r", "运行中", 2), BusLens("s", "来源")), "a", {}, {})
                                BusDesk(
                                    listOf(BusKey("p", "参与者", "users", {}), BusKey("r", "资源", "server", {}), BusKey("m", "我", "user", {})),
                                    tray = { TrayStrip(3, "sparkles", "DSH 请求执行", "高风险", {}) },
                                )
                            }
                        }
                    }
                }
                onRoot().captureRoboImage("build/outputs/roborazzi/bus_desk_${if (dark) "dark" else "light"}.png")
            }
        }
    }
}
