package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.ExperimentalRoborazziApi
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

/** 数据卡家族补的图 (Charts2.kt): 热力格 + 图例, 堆叠柱, 分段环, 迷你火花线; 手机宽度亮暗各一张。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class Charts2ShotTest {
    @Test
    fun shots() {
        for (dark in listOf(false, true)) {
            runDesktopComposeUiTest(390, 820) {
                setContent {
                    AioaTheme(Appearance(dark = dark)) {
                        val p = chartPalette()
                        val c = Aioa.colors
                        Column(Modifier.fillMaxSize().background(c.background).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            Card {
                                BigNumber("23", "次 本周")
                                HeatCells(GH_HEAT, 7, p.green, highlight = 120)
                                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { HeatScale(p.green) }
                            }
                            DataCard("git-pull-request", "PR", "9", unit = "合入", meta = "14 天", delta = "新开 12", caption = "绿合入, 蓝新开, 红没合入就关", accent = p.success) {
                                StackBars(GH_PR_STACKS, listOf(p.success, p.accent, p.danger), labels = List(GH_PR_STACKS.size) { if (it % 6 == 0) "${it + 10}" else "" }, legend = listOf("合入", "新开", "关闭"))
                            }
                            DataCard("circle-play", "CI 成功率", "86", unit = "%", meta = "最近 14 次", delta = "2 失败", deltaTone = c.danger, caption = "最新 build · main · 3 分钟前", accent = p.green) {
                                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                                    RingMeter(listOf(TickPart(12 / 14f, c.success), TickPart(2 / 14f, c.danger))) { BigNumber("12/14", sizeSp = 17) }
                                }
                            }
                            Card {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    Column(Modifier.weight(1f)) { BigReadout("CPU", "82", unit = "%") }
                                    MiniSpark(listOf(20f, 24f, 22f, 30f, 28f, 41f, 38f, 55f, 61f, 72f, 82f), p.amber, Modifier.width(120.dp))
                                }
                            }
                        }
                    }
                }
                waitForIdle()
                onRoot().captureRoboImage("build/outputs/roborazzi/kit/charts2-${if (dark) "dark" else "light"}.png")
            }
        }
    }
}
