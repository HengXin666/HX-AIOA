package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AreaChart
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.LineChart
import com.hengxin.aioa.kit.UsageBar
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Ring
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.StatCard
import com.hengxin.aioa.kit.StatusTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.chartPalette
import kotlin.math.sin

private val SPEND = List(30) { i -> 52f + 18f * sin(i / 3.2f) + i * 1.4f + (i % 4) * 3f }
private val REQS = List(24) { i -> 40f + 30f * sin(i / 2.4f + 1f) + (i % 3) * 6f }

/** 石墨主题的整屏样张 (#230): 只用组件库的件, 看换皮后的层次, 荧光图表, 胶囊按钮与单色控件。 */
@Composable
fun GraphiteDemo() {
    val c = Aioa.colors
    val pal = chartPalette()
    var lens by remember { mutableStateOf(0) }
    var auto by remember { mutableStateOf(true) }
    var query by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("总览", c.text, 28, Modifier.weight(1f), weight = FontWeight.SemiBold)
            StatusTag("在线", c.success)
        }
        Card {
            CardHeader("activity", "本月 API 花费", "近 30 天")
            Row(verticalAlignment = Alignment.Bottom) {
                Text("2,017", c.text, 40, weight = FontWeight.Light)
                Text(".09", c.textSecondary, 22, Modifier.padding(bottom = 4.dp), weight = FontWeight.Light)
                Spacer(Modifier.width(6.dp))
                Text("元", c.textSecondary, 15, Modifier.padding(bottom = 6.dp))
                Spacer(Modifier.weight(1f))
                SoftTag("↓ 12%", c.success)
            }
            LineChart(SPEND.mapIndexed { i, v -> Point("${i + 1} 日", v) }, " 元", height = 132.dp, showExtremes = false)
        }
        // 并排两卡等高: 行取最高的那张, 卡再撑满
        Row(Modifier.height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Card(Modifier.weight(1f).fillMaxHeight()) {
                CardHeader("git-pull-request", "PR 审查")
                Box(Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Ring(0.62f, pal.teal, Modifier.size(76.dp), stroke = 5.dp) { Text("5/8", c.text, 17, weight = FontWeight.SemiBold) }
                }
                Text("已审 5 个文件 · 剩 3 个", c.textSecondary, 12)
            }
            Card(Modifier.weight(1f).fillMaxHeight()) {
                CardHeader("cpu", "nas-01")
                UsageBar("CPU", 1.5f, 4f, "核", pal.primary, segments = 16)
                UsageBar("内存", 5.7f, 8f, "GB", pal.amber, segments = 16)
                UsageBar("磁盘", 1.2f, 2f, "TB", pal.teal, segments = 16)
            }
        }
        StatCard("gauge", "请求 / 小时", 412f, "次", delta = "比昨天多 8%", trend = REQS)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("全部 5", "运行中 2", "已完成 3").forEachIndexed { i, t -> Chip(t, lens == i) { lens = i } }
        }
        HomeSection("运行中", count = 2) {
            HomeRow("重建 gallery 镜像", "nas-01 · 第 4/7 步", "57%", divider = true, lead = { Glyph("container") })
            HomeRow("PR 审查 #231", "codex · 20:32 开始", "62%", divider = true, lead = { AgentFace("codex", 36.dp) })
            HomeRow("自动重试失败任务", "出错后 5 分钟再跑一次", lead = { Glyph("rotate-cw") }, end = { FlatSwitch(auto) { auto = it } })
        }
        Card {
            CardHeader("activity", "请求走势", "24 小时")
            AreaChart(REQS, pal.accent, Modifier.fillMaxWidth().height(96.dp))
        }
        Field(query, { query = it }, label = "搜索", placeholder = "消息, 任务, 主机")
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            HxButton("稍后", {}, Modifier.weight(1f), variant = HxButtonVariant.Secondary, icon = "clock")
            HxButton("批准一次", {}, Modifier.weight(1f), icon = "check")
        }
    }
}
