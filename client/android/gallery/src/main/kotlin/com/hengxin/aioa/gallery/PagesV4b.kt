package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.ButtonStyle
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.CountUp
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeTopBar
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.PageFrame
import com.hengxin.aioa.kit.Panel
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.SpaceTabs
import com.hengxin.aioa.kit.StatTile
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.TaskCardData
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.kit.TaskPhase
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.hxPalette

// 页面布局样张 (#230 第三批) 之二: Agent 页, 周报; 与 App 的 AgentPage / WeeklyReport 一一对应

/** Agent 页 (一级栏): 三格概况, 电脑一组, 进行中 / 已结束的任务卡。 */
@Composable
fun PgAgent() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().background(c.background)) {
        HomeTopBar("Agent", false, {}, {}, false, {}, dot = false)
        SpaceTabs(TABS, "AGENT", {})
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatTile("bell", "1", "等我确认", Modifier.weight(1f), dot = c.warning)
                StatTile("activity", "1", "运行中", Modifier.weight(1f))
                StatTile("circle-check", "12", "已结束", Modifier.weight(1f))
            }
            Column {
                SectionTitle("电脑", 1)
                ListGroup {
                    HomeRow("hx-desktop", lead = { Glyph("monitor") }, end = { SoftTag("在线", c.success) })
                    HomeRow("mbp-14", divider = true, lead = { Glyph("monitor") }, end = { SoftTag("离线", c.textSecondary) })
                }
            }
            SectionTitle("进行中", 2, strong = true)
            TaskCard(TaskCardData("t1", "codex", "部署 gallery 到 nas-01", TaskPhase.Waiting, "3 分钟前", question = "要执行 docker compose up -d 吗?", options = listOf(TaskOption("y", "批准", ButtonStyle.Primary), TaskOption("n", "拒绝", ButtonStyle.Danger)), danger = true))
            TaskCard(TaskCardData("t2", "claude", "重排安卓剩余页面", TaskPhase.Running, "刚刚", summary = "数据源, Docker, 网盘, Agent, 待办, 周报", progress = 0.6f, step = "第 4 / 7 步"))
        }
    }
}

/** 周报: 小节标题在卡片外 (与卡片里的字同一条竖线), 组距 24; 配置块是带色调的数字格。 */
@Composable
fun PgReport() {
    val c = Aioa.colors
    val pal = hxPalette()
    PageFrame("周报", {}, gap = 24.dp) {
        Column(Modifier.padding(start = 16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("第 49 周 · 11.30 - 12.6", c.text, 22, weight = FontWeight.SemiBold)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { Chip("本周", true) {}; Chip("上一周", false) {} }
        }
        RSection("01 我用了多久") {
            Row(verticalAlignment = androidx.compose.ui.Alignment.Bottom) {
                CountUp(6, 34, c.text); Text("小时", c.textSecondary, 15, Modifier.padding(bottom = 8.dp))
                CountUp(42, 34, c.text); Text("分", c.textSecondary, 15, Modifier.padding(bottom = 8.dp))
            }
            Text("前台时长 · 比上周 -12%", c.textSecondary, 13)
        }
        RSection("03 我和谁聊得多") {
            listOf("衡" to 86, "codex" to 54, "claude" to 31).forEachIndexed { i, (n, k) ->
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("${i + 1}", c.textSecondary, 12)
                        Text(n, c.text, 14, Modifier.weight(1f))
                        Text("$k", c.text, 14, weight = FontWeight.SemiBold)
                    }
                    Box(Modifier.fillMaxWidth().height(5.dp).clip(CircleShape).background(c.surfaceAlt)) {
                        Box(Modifier.fillMaxWidth(k / 86f).height(5.dp).clip(CircleShape).background(pal.chart2))
                    }
                }
            }
        }
        RSection("04 我配置了多少") {
            listOf(listOf(Triple("群", 9, "3 个有 Agent"), Triple("数据源", 4, "GitHub 2")), listOf(Triple("插件", 7, "2 个有界面"), Triple("主机", 2, "都在线"))).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEachIndexed { k, (label, n, note) ->
                        val tone = if (k == 0) pal.chart2 else pal.chart4
                        Column(Modifier.weight(1f).clip(RoundedCornerShape(AioaShape.container)).background(tone.copy(alpha = 0.08f)).padding(12.dp)) {
                            CountUp(n, 24, c.text)
                            Text(label, c.text, 13)
                            Text(note, c.textSecondary, 11)
                        }
                    }
                }
            }
        }
        Paragraph("数据口径: 前台时长 = 本机记录的 App 回到前台到离开前台; 消息来自本机消息库, 撤回的不算。", c.textSecondary, 12, modifier = Modifier.padding(horizontal = 16.dp))
    }
}

@Composable
private fun RSection(title: String, content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, Aioa.colors.textSecondary, 13, Modifier.padding(start = 16.dp), weight = FontWeight.Medium)
        Panel(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content) }
    }
}
