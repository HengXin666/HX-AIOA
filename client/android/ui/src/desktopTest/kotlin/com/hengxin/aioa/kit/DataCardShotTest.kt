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

/** 数据卡 (refs/grok-cards.png) 与活动卡件 (refs/activity-card.png): 计划虚线 + 目标环, 阶梯 + avg + 区间, 只亮当前柱, 分段刻度条; 手机宽度亮暗各一张。 */
@OptIn(ExperimentalTestApi::class, ExperimentalRoborazziApi::class)
class DataCardShotTest {
    @Test
    fun shots() {
        for (dark in listOf(false, true)) {
            runDesktopComposeUiTest(390, 760) {
                setContent {
                    AioaTheme(Appearance(dark = dark)) {
                        val p = chartPalette()
                        val c = Aioa.colors
                        Column(Modifier.fillMaxSize().background(c.background).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            DataCard("gauge", "CF 额度", "41", unit = "%", meta = "今天 · %", delta = "预计 78%", deltaTone = c.warning, caption = "DO 请求 · 08:00 重置", accent = p.amber, onClick = {}) {
                                TrendChart(
                                    listOf(0f, 3f, 7f, 12f, 18f, 22f, 26f, 31f, 35f, 38f, 41f), it, now = 0.55f, plan = listOf(50f, 59f, 68f, 78f), target = 100f, lo = 0f, hi = 100f,
                                    ticks = listOf(ChartTick(0f, "08"), ChartTick(0.55f, "现在", now = true), ChartTick(1f, "08")),
                                )
                            }
                            DataCard("cpu", "nas-01 CPU", "36", unit = "%", meta = "最近 · %", delta = "↑ 57%", tone = DataTone.Ok, caption = "高于均值 21", accent = p.teal) {
                                TrendChart(listOf(12f, 10f, 9f, 9f, 11f, 18f, 24f, 22f, 19f, 21f, 26f, 30f, 28f, 33f, 36f), it, avg = 21f, band = ChartBand(0f, 0.28f, "空闲"), step = true, lo = 0f, hi = 40f)
                            }
                            DataCard("activity", "DO 请求", "3.2k", unit = "次", meta = "每小时", delta = "↑ 6%", deltaTone = c.success, caption = "这一小时比上一小时多 180 次", accent = p.green) {
                                FocusBars(listOf(2.1f, 2.6f, 1.8f, 3.0f, 2.9f, 2.4f, 3.2f), it, labels = listOf("10", "", "12", "", "14", "", "16"), target = 2.5f)
                            }
                            Card {
                                BigReadout("CPU", "82", unit = "%", note = "高负载 · 4 核", sizeSp = 48)
                                val parts = listOf(TickPart(0.61f, p.amber, "server"), TickPart(0.12f, c.text, "worker"), TickPart(0.04f, c.textSecondary, "其他"))
                                TickMeter(parts)
                                TickLegend(parts)
                                Readouts(listOf(Readout("下行", "104 KB/s"), Readout("上行", "44 KB/s"), Readout("负载", "1.42"), Readout("在线", "99.8%")))
                            }
                        }
                    }
                }
                waitForIdle()
                onRoot().captureRoboImage("build/outputs/roborazzi/kit/data_cards-${if (dark) "dark" else "light"}.png")
            }
        }
    }
}
