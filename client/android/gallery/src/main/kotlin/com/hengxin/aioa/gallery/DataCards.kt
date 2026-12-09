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
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.SourceFig
import com.hengxin.aioa.kit.SourceLine
import com.hengxin.aioa.kit.RankBars
import com.hengxin.aioa.kit.RankItem
import com.hengxin.aioa.kit.StackBars
import com.hengxin.aioa.kit.StatusCells
import com.hengxin.aioa.kit.StatusLegend
import com.hengxin.aioa.kit.CellStatus
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.TickLegend
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.TrendChart
import com.hengxin.aioa.kit.hxPalette

// 24 小时心跳, 每格 24 分钟: 开头没数据, 中间两格延迟大, 一格失联
internal val UPTIME = List(60) { i -> when { i < 6 -> CellStatus.NoData; i == 21 || i == 22 -> CellStatus.Degraded; i == 40 -> CellStatus.Down; else -> CellStatus.Up } }

// 数据卡与活动卡样张 (refs/grok-cards.png, refs/activity-card.png): 件已搬进 ui/ (DataCard, TrendChart, FocusBars, TickMeter), 这里只喂假数据

@Composable
fun DataCardsDemo() {
    val c = Aioa.colors
    val pal = hxPalette()
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        DataCard("gauge", "CF 额度", "41", unit = "%", meta = "今天", delta = "预计 78%", deltaTone = c.warning, tone = DataTone.Ok, caption = "DO 请求 · 按当前速度 08:00 前不会超额", accent = pal.chart3, onClick = {}) {
            TrendChart(
                listOf(0f, 3f, 7f, 12f, 18f, 22f, 26f, 31f, 35f, 38f, 41f), it, now = 0.55f, plan = listOf(50f, 59f, 68f, 78f), target = 100f, lo = 0f, hi = 100f,
                ticks = listOf(ChartTick(0f, "08"), ChartTick(0.55f, "现在", now = true), ChartTick(1f, "08")),
            )
        }
        DataCard("cpu", "nas-01 CPU", "36", unit = "%", meta = "最近", delta = "↑ 57%", tone = DataTone.Ok, caption = "高于均值 21 · 前段空闲", accent = pal.chart2, onClick = {}) {
            TrendChart(
                listOf(12f, 10f, 9f, 9f, 11f, 18f, 24f, 22f, 19f, 21f, 26f, 30f, 28f, 33f, 36f), it, avg = 21f, band = ChartBand(0f, 0.28f, "空闲"), step = true, lo = 0f, hi = 40f,
                unit = "%", ticks = listOf(ChartTick(0f, "14:02"), ChartTick(1f, "现在", now = true)),
            )
        }
        DataCard("activity", "在线", "98.3", unit = "%", meta = "24 小时", tone = DataTone.Warn, caption = "现在在线 · 每格 24 分钟", accent = pal.chart5, chartBelow = true) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusCells(UPTIME, ticks = listOf(ChartTick(0f, "昨天 16:00"), ChartTick(1f, "现在", now = true)))
                StatusLegend(UPTIME)
            }
        }
        DataCard("memory-stick", "内存", "", meta = "最近", loading = true) {}
        DataCard("hard-drive", "磁盘", "", meta = "最近", empty = "探针还没上报磁盘") {}
        DataCard("activity", "DO 请求", "3.2k", unit = "次", meta = "每小时 · 次", delta = "↑ 6%", deltaTone = c.success, caption = "这一小时比上一小时多 180 次", accent = pal.chart5) {
            FocusBars(listOf(2.1f, 2.6f, 1.8f, 3.0f, 2.9f, 2.4f, 3.2f), it, labels = listOf("10", "", "12", "", "14", "", "16"), target = 2.5f, fmt = { "%.1f".format(it) })
        }
        SourceLinesDemo()
        ActivityDemo()
        Charts2Demo()
    }
}

/** 来源小看板 (铃铛数据道 #431): 有告警的置顶, 推断的告警标 "推断", 没数据的写未上报。 */
@Composable
private fun SourceLinesDemo() {
    KitRowGroup {
        SourceLine("vps", "40 分钟前", "server", DataTone.Critical, listOf(SourceFig("4%", "CPU"), SourceFig("41%", "内存")), alerts = 1, critical = true, note = "离线", onClick = {})
        SourceLine("服务器", "20 分钟前", "layout-dashboard", DataTone.Warn, listOf(SourceFig("34%", "CPU"), SourceFig("88%", "磁盘", DataTone.Warn)), spark = listOf(20f, 28f, 25f, 31f, 34f), note = "20 分钟没更新", derived = true, onClick = {})
        SourceLine("地铁", "2 分钟前", "clock", DataTone.Ok, listOf(SourceFig("4 分钟", "下一班", delta = "准点", deltaTone = DataTone.Ok), SourceFig("中", "拥挤")), onClick = {})
        SourceLine("云 Agent", "未上报 · 3 小时前看到", "layout-dashboard", DataTone.Neutral, emptyList(), onClick = {})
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
