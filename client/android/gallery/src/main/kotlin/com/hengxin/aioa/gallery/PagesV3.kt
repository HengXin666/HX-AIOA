package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.page
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AreaChart
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HomeSpace
import com.hengxin.aioa.kit.HomeTopBar
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.LineChart
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.LiveDot
import com.hengxin.aioa.kit.PAGE_MARGIN
import com.hengxin.aioa.kit.Panel
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.SpaceTabs
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.UsageBar
import com.hengxin.aioa.kit.chartPalette
import kotlin.math.sin

// 页面布局样张 (#230 第二批): 只用组件库的件, 照 App 的总览 / 资源 / 主机卡排, 给主人看对齐与层次
private val CPU = List(30) { i -> 22f + 14f * sin(i / 2.6f) + (i % 5) * 2.5f }
private val CPU2 = List(30) { i -> 48f + 10f * sin(i / 3.4f + 1f) + (i % 3) * 3f }
internal val TABS = listOf(
    HomeSpace("OVERVIEW", "总览", "gauge"),
    HomeSpace("CHAT", "消息", "message-circle", badge = 3),
    HomeSpace("AGENT", "Agent", "activity"),
    HomeSpace("RESOURCES", "资源", "server"),
)

/** 一级页: 首页顶栏 + 置顶标签 + 一列卡片 (页边距 16, 卡距 12), 与 App 的 PageColumn 同一套。 */
@Composable
fun PgRoot(title: String, tab: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().background(Aioa.colors.page)) {
        HomeTopBar(title, false, {}, {}, false, {}, dot = true)
        SpaceTabs(TABS, tab, {})
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap),
            content = content,
        )
    }
}

/** 行尾: 当前值 + 箭头 (设置页 NavRow 的样子)。 */
@Composable
fun PgGo(value: String = "") {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        if (value.isNotEmpty()) Text(value, c.textSecondary, 13)
        Icon("chevron-right", c.textSecondary, 16.dp)
    }
}

/** 总览 v2: 概况三行与卡片里的字对齐, 资源块给 "已用 / 总量"。 */
@Composable
fun PgOverview() {
    val c = Aioa.colors
    val pal = chartPalette()
    PgRoot("总览", "OVERVIEW") {
        Column(Modifier.padding(start = 16.dp, top = 8.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("星期四 · 12 月 3 日", c.textSecondary, 13)
            Text("2 件事等你决定", c.text, 22, weight = FontWeight.SemiBold)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                LiveDot(c.success, 7.dp)
                Text("已连接 · 3 个云 Agent · 1 个任务在跑", c.textSecondary, 13)
            }
        }
        HomeSection("需要我", count = 2, strong = true) {
            HomeRow("批准部署 gallery 到 nas-01", "codex · 等你确认 · 3 分钟前", lead = { Glyph("shield-check", c.warning) }, end = { PgGo() })
            HomeRow("nas-01 磁盘超过 90%", "探针告警 · 12 分钟前", divider = true, lead = { Glyph("alert-triangle", c.danger) }, end = { PgGo() })
        }
        Column {
            SectionTitle("资源", 2, action = "全部")
            Panel(Modifier.fillMaxWidth()) {
                HostBlock("nas-01", "Debian 12", 1.6f, 4f, 5.7f, 15.6f, CPU, pal.teal)
                Box(Modifier.padding(start = 16.dp).fillMaxWidth().height(0.5.dp).background(c.border))
                HostBlock("vps-hk", "Ubuntu 24.04", 0.9f, 2f, 1.3f, 1.9f, CPU2, pal.green)
            }
        }
        HomeSection("正在发生", action = "全部") {
            HomeRow("PR #231 已合并", "HX-AIOA · 刚刚", lead = { Glyph("git-pull-request") }, trail = "20:41")
            HomeRow("周报已生成", "上周 128 条消息, 9 个任务", divider = true, lead = { Glyph("file-text") }, trail = "09:00")
        }
    }
}

@Composable
private fun HostBlock(name: String, os: String, cpu: Float, cores: Float, mem: Float, memTotal: Float, trend: List<Float>, tone: androidx.compose.ui.graphics.Color) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(name, c.text, 15, weight = FontWeight.SemiBold)
            Text(os, c.textSecondary, 12, Modifier.weight(1f))
            SoftTag("在线", c.success)
        }
        Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                UsageBar("CPU", cpu, cores, "核", tone, segments = 16)
                UsageBar("内存", mem, memTotal, "GB", tone, segments = 16)
            }
            AreaChart(trend, tone, Modifier.width(88.dp).height(56.dp), grid = false)
        }
    }
}

/** 资源页: 入口并成一组, 主机卡给已用 / 总量, 网速等是小事实, 操作是胶囊。 */
@Composable
fun PgResources() {
    val c = Aioa.colors
    val pal = chartPalette()
    PgRoot("资源", "RESOURCES") {
        ListGroup {
            HomeRow("添加主机", "一行命令安装探针", lead = { Glyph("server") }, end = { PgGo() })
            HomeRow("Docker", "按 compose 项目看容器, 日志与配置文件", divider = true, lead = { Glyph("container") }, end = { PgGo() })
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Dot(c.success)
                Text("nas-01", c.text, 17, Modifier.weight(1f), FontWeight.SemiBold)
                Text("实时", c.textSecondary, 12)
            }
            Text("192.168.1.20 · Debian 12 · x86_64 · 探针 v7", c.textSecondary, 12)
            Column(Modifier.padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                UsageBar("CPU", 1.6f, 4f, "核", pal.primary, segments = 24)
                UsageBar("内存", 5.7f, 15.6f, "GB", pal.amber, segments = 24)
                UsageBar("磁盘", 312f, 931.5f, "GB", pal.teal, segments = 24)
            }
            KitFacts(listOf(KitFact("网速", "↓1.2 MB/s ↑86 KB/s"), KitFact("负载", "0.42"), KitFact("在线率 24h", "99.8%"), KitFact("已运行", "12 天 4 小时")), Modifier.padding(top = 4.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("自动更新", c.text, 15)
                    Paragraph("服务端有新版探针时, 这台一上线就自动更新。", c.textSecondary, 12)
                }
                FlatSwitch(true)
            }
            Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("终端", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "terminal")
                HxButton("更新探针", {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "refresh-cw")
                Spacer(Modifier.weight(1f))
                HxButton("删除", {}, variant = HxButtonVariant.Destructive, size = HxButtonSize.Sm, icon = "trash-2")
            }
        }
        Card {
            CardHeader("activity", "nas-01 CPU 走势", "探针")
            LineChart(CPU.mapIndexed { i, v -> Point("20:${10 + i}", v) }, "%", height = 120.dp, threshold = 90f, showExtremes = false)
        }
    }
}
