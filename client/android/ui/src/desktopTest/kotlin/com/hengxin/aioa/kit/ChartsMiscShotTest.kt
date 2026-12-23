package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

/** 图表补充形态 (ChartsMisc.kt): 叠层柱放在数据卡里, 排行条放在卡片里; 手机宽度亮暗各一张。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class ChartsMiscShotTest {
    @Test
    fun shots() {
        for (dark in listOf(false, true)) {
            runDesktopComposeUiTest(390, 520) {
                setContent {
                    AioaTheme(Appearance(dark = dark)) {
                        val p = chartPalette()
                        val c = Aioa.colors
                        Column(Modifier.fillMaxSize().background(c.background).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            DataCard("globe", "example.com", "18.4k", unit = "次", meta = "24 小时 · 次", delta = "缓存 42%", caption = "每小时请求, 柱底浅色为缓存命中", accent = p.teal) {
                                StackBars(
                                    listOf(420f, 380f, 300f, 520f, 760f, 900f, 640f, 810f).zip(listOf(200f, 150f, 120f, 210f, 330f, 380f, 260f, 350f)) { v, h -> listOf(h, v - h) },
                                    listOf(it, it.copy(alpha = 0.45f)), labels = listOf("00", "", "06", "", "12", "", "18", ""),
                                )
                            }
                            Card {
                                RankBars(
                                    listOf(
                                        RankItem("api.example.com", "12.1k", 1f, "Worker hub"),
                                        RankItem("www.example.com", "4.2k", 0.35f, "Pages"),
                                        RankItem("old.example.com", "980", 0.08f, "5xx 23%", c.danger),
                                    ),
                                    p.teal,
                                )
                            }
                        }
                    }
                }
                waitForIdle()
                onRoot().captureRoboImage("build/outputs/roborazzi/kit/charts_misc-${if (dark) "dark" else "light"}.png")
            }
        }
    }
}
