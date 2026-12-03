package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BigReadout
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.ChartBand
import com.hengxin.aioa.kit.ChartTick
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.FocusBars
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Readout
import com.hengxin.aioa.kit.Readouts
import com.hengxin.aioa.kit.RankBars
import com.hengxin.aioa.kit.RankItem
import com.hengxin.aioa.kit.StackBars
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.TrendChart
import com.hengxin.aioa.kit.hxPalette

// 数据卡与活动卡样张 (refs/grok-cards.png, refs/activity-card.png): 件已搬进 ui/ (DataCard, TrendChart, FocusBars, TickMeter), 这里只喂假数据

@Composable
fun DataCardsDemo() {
    val c = Aioa.colors
    val pal = hxPalette()
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DataCard("gauge", "CF 额度", "41", unit = "%", meta = "今天 · %", delta = "预计 78%", deltaTone = c.warning, caption = "DO 请求 · 按当前速度 08:00 前不会超额", accent = pal.chart3, onClick = {}) {
            TrendChart(
                listOf(0f, 3f, 7f, 12f, 18f, 22f, 26f, 31f, 35f, 38f, 41f), it, now = 0.55f, plan = listOf(50f, 59f, 68f, 78f), target = 100f, lo = 0f, hi = 100f,
                ticks = listOf(ChartTick(0f, "08"), ChartTick(0.55f, "现在", now = true), ChartTick(1f, "08")),
            )
        }
        DataCard("cpu", "nas-01 CPU", "36", unit = "%", meta = "最近 · %", delta = "↑ 57%", deltaTone = c.warning, caption = "高于均值 21 · 前段空闲", accent = pal.chart2, onClick = {}) {
            TrendChart(listOf(12f, 10f, 9f, 9f, 11f, 18f, 24f, 22f, 19f, 21f, 26f, 30f, 28f, 33f, 36f), it, avg = 21f, band = ChartBand(0f, 0.28f, "空闲"), step = true, lo = 0f, hi = 40f)
        }
        DataCard("activity", "DO 请求", "3.2k", unit = "次", meta = "每小时 · 次", delta = "↑ 6%", deltaTone = c.success, caption = "这一小时比上一小时多 180 次", accent = pal.chart5) {
            FocusBars(listOf(2.1f, 2.6f, 1.8f, 3.0f, 2.9f, 2.4f, 3.2f), it, labels = listOf("10", "", "12", "", "14", "", "16"), target = 2.5f, fmt = { "%.1f".format(it) })
        }
        ActivityDemo()
        MiscChartsDemo()
    }
}

/** 补充形态 (ChartsMisc.kt): 叠层柱 (每小时请求, 柱底浅色是缓存命中) 与排行条 (主机名请求数, 5xx 多的标红)。 */
@Composable
fun MiscChartsDemo() {
    val c = Aioa.colors
    val pal = hxPalette()
    DataCard("globe", "example.com", "18.4k", unit = "次", meta = "24 小时 · 次", delta = "缓存 42%", caption = "每小时请求, 柱底浅色为缓存命中", accent = pal.chart2) {
        StackBars(listOf(420f, 380f, 300f, 520f, 760f, 900f, 640f, 810f), listOf(200f, 150f, 120f, 210f, 330f, 380f, 260f, 350f), it, labels = listOf("00", "", "06", "", "12", "", "18", ""))
    }
    Card {
        RankBars(
            listOf(
                RankItem("api.example.com", "12.1k", 1f, "Worker hub"),
                RankItem("www.example.com", "4.2k", 0.35f, "Pages"),
                RankItem("old.example.com", "980", 0.08f, "5xx 23%", c.danger),
            ),
            pal.chart2,
        )
    }
}

/** 活动卡: 大数字 + 刻度条 (按来源分色) + 图例, 两列小读数, 等宽读数行, 玻璃次按钮 + 实心主按钮。 */
@Composable
private fun ActivityDemo() {
    val pal = hxPalette()
    val c = Aioa.colors
    Card {
        BigReadout("CPU", "82", unit = "%", note = "高负载 · 4 核", sizeSp = 48)
        val parts = listOf(TickPart(0.61f, pal.chart3, "server"), TickPart(0.12f, c.text, "worker"), TickPart(0.04f, c.textSecondary, "其他"))
        TickMeter(parts)
        TickLegend(parts)
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BigReadout("内存", "24", unit = "/ 48 GB", note = "内存压力低")
                TickMeter(listOf(TickPart(0.5f, c.text)), ticks = 24, height = 14.dp)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BigReadout("磁盘", "14", unit = "%", note = "还剩 1.6 TB")
                TickMeter(listOf(TickPart(0.14f, c.text)), ticks = 24, height = 14.dp)
            }
        }
        Readouts(listOf(Readout("下行", "104 KB/s"), Readout("上行", "44 KB/s"), Readout("负载", "1.42"), Readout("在线", "99.8%")), Modifier.padding(top = 8.dp))
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("更新探针", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "refresh-cw")
            HxButton("打开终端", {}, Modifier.weight(1f), icon = "terminal")
        }
    }
}
