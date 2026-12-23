package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 复刻 app/.../ui 的 chat/MailList + MailDetail, settings/CfUsagePage (CfTimelineSection, CfZonesSection), settings 调试页图表 (DebugCharts, AppPowerVisual), HomeSearch, EventSheet 的排法, 假数据
private val CUM = listOf(0f, 0.8f, 1.9f, 3.1f, 4.6f, 6.0f, 7.2f, 8.9f, 10.4f, 12.1f)
private val PLAN = listOf(16f, 22f, 28f, 35f, 41f)
private val REQ = listOf(420f, 380f, 300f, 260f, 520f, 760f, 900f, 640f, 810f, 700f, 560f, 610f)
private val HIT = listOf(200f, 150f, 120f, 100f, 210f, 330f, 380f, 260f, 350f, 300f, 240f, 280f)

/** 邮件列表: 验证码大读数卡 + 日期分段 + 行 (无分隔线, 计数胶囊, 软标签)。 */
@Composable
fun MailListShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("邮件", {}, actions = { TopBarRound("search", false) {} })
        Card(Modifier.padding(horizontal = 16.dp, vertical = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PersonLead("G")
                Column(Modifier.weight(1f)) {
                    Text("GitHub 的验证码", c.textSecondary, 12)
                    Text("482913", c.accent, 28, weight = FontWeight.Light)
                    Text("刚刚收到 · 9 分钟内有效", c.textSecondary, 12)
                }
                Icon("copy", c.accent, 20.dp)
            }
        }
        Text("今天", c.textSecondary, 12, Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
        Mail("GitHub", "[HX-AIOA] PR #244 安卓内部页换新 kit", "CI 通过, 等你审", "10:42", true, 3) { SoftTag("HX-AIOA", c.textSecondary) }
        Mail("Cloudflare", "Daily usage report", "Workers 请求 41%, DO 存储 12%", "09:15", false)
        Text("昨天", c.textSecondary, 12, Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
        Mail("支付宝", "账单提醒", "本月账单 1,284.00 元, 12 月 10 日到期", "昨天", false) { SoftTag("可疑发件人", c.danger) }
        Mail("小王", "周末聚会", "周六晚上 7 点老地方", "昨天", false)
    }
}

@Composable
private fun Mail(from: String, subject: String, preview: String, time: String, unread: Boolean, n: Int = 1, tags: (@Composable () -> Unit)? = null) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = 6.dp, end = 16.dp, top = 12.dp, bottom = 12.dp)) {
        Box(Modifier.padding(top = 18.dp, end = 4.dp), contentAlignment = Alignment.Center) { if (unread) Dot(c.accent) else Box(Modifier.padding(4.dp)) }
        PersonLead(from)
        Column(Modifier.padding(start = 12.dp).weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(from, c.text, 15, Modifier.weight(1f, fill = false), weight = if (unread) FontWeight.Bold else FontWeight.Normal)
                if (n > 1) CountChip(n)
                Box(Modifier.weight(1f))
                Text(time, if (unread) c.accent else c.textSecondary, 12)
            }
            Text(subject, c.text, 15, Modifier.padding(top = 2.dp), weight = if (unread) FontWeight.SemiBold else FontWeight.Normal)
            Paragraph(preview, c.textSecondary, 13, maxLines = 2, modifier = Modifier.padding(top = 2.dp))
            tags?.let { Box(Modifier.padding(top = 6.dp)) { it() } }
        }
    }
}

/** 邮件详情: PageBar (偏好圆钮) + 主题 + 发件人 + 同主题几封 (KitRowGroup, 当前铺浅底)。 */
@Composable
fun MailDetailShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("GitHub", {}, sub = "3 封", actions = { TopBarRound("sliders-horizontal", false) {} })
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Paragraph("[HX-AIOA] PR #244 安卓内部页换新 kit", c.text, 22)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { SoftTag("通知", c.textSecondary) }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PersonLead("G")
                Column {
                    Text("GitHub", c.text, 15, weight = FontWeight.SemiBold)
                    Text("notifications@github.com · 10:42", c.textSecondary, 12)
                }
            }
            Paragraph("CI 全部通过: 安卓构建 · 截图 · check:kit。等你审, 合入后会部署。", c.text, 15)
        }
        Text("同一主题 3 封", c.textSecondary, 12, Modifier.padding(start = 16.dp, top = 8.dp, bottom = 6.dp))
        KitRowGroup(Modifier.padding(horizontal = 16.dp)) {
            KitRow("GitHub", "CI 全部通过", status = "10:42", selected = true)
            KitRow("GitHub", "Codex 推了 2 个提交", status = "09:58")
            KitRow("GitHub", "PR 已创建", status = "09:30")
        }
    }
}

/** CF 额度页: 分段刻度条 (按 worker 分色) + 按时段数据卡 (累计 + 预计虚线 + 额度环) + 域名数据卡 (叠层柱) + 状态码刻度条 + 主机名排行。 */
@Composable
fun CfUsageShot() {
    val c = Aioa.colors
    val p = chartPalette()
    LiuliPage { PageFrame("CF 额度", {}, gap = 16.dp) {
        val parts = listOf(TickPart(0.22f, c.accent, "hub"), TickPart(0.12f, c.success, "probe"), TickPart(0.07f, c.warning, "其他"))
        KitRowGroup {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row { Text("Workers 请求", c.text, 15, Modifier.weight(1f)); Text("41%", c.text, 15, weight = FontWeight.Medium) }
                TickMeter(parts, ticks = 40, height = 14.dp)
                Text("41,022 / 100,000 次", c.textSecondary, 12)
            }
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row { Text("DO 存储 (整个账号)", c.text, 15, Modifier.weight(1f)); Text("86%", c.danger, 15, weight = FontWeight.Medium) }
                TickMeter(listOf(TickPart(0.86f, c.danger)), ticks = 40, height = 14.dp)
                Text("4.3 GB / 5.0 GB", c.textSecondary, 12)
            }
        }
        DataCard("activity", "DO 请求", "12.1k", unit = "次", meta = "今天累计", delta = "12.1%", caption = "按当前速度, 预计全天 41%", accent = p.teal) {
            TrendChart(CUM, it, now = 0.62f, plan = PLAN, target = 100f, lo = 0f, ticks = listOf(ChartTick(0f, "08:00"), ChartTick(0.62f, "现在", now = true), ChartTick(1f, "08:00")))
        }
        DataCard("globe", "example.com", "18.4k", unit = "次", meta = "24 小时 · 每小时", delta = "缓存 42%", caption = "6.1 GB · 威胁 12", accent = p.teal, onClick = {}) {
            StackBars(REQ.zip(HIT) { v, h -> listOf(h, v - h) }, listOf(it, p.amber), legend = listOf("缓存", "回源"))
        }
        KitRowGroup {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val st = listOf(TickPart(0.82f, c.success, "2xx"), TickPart(0.1f, c.accent, "3xx"), TickPart(0.06f, c.warning, "4xx"), TickPart(0.02f, c.danger, "5xx"))
                TickMeter(st, ticks = 40, height = 14.dp)
                TickLegend(st)
                RankBars(listOf(RankItem("api.example.com", "12.1k", 1f, "Worker hub"), RankItem("old.example.com", "980", 0.08f, "5xx 23%", c.danger)), p.teal, unit = "次")
            }
        }
    } }
}

/** 调试页: 请求大读数 + 读数行 + 状态刻度条 + 排行; 本 App 耗电柱 (只亮当前小时); 整机电量走势。 */
@Composable
fun DebugChartsShot() {
    val c = Aioa.colors
    val p = hxPalette()
    LiuliPage { PageFrame("连接与调试", {}, gap = 16.dp) {
        KitRowGroup {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                BigReadout("请求", "214", unit = "次", note = "3 次失败")
                Readouts(listOf(Readout("中位", "86 ms"), Readout("P95", "412 ms"), Readout("失败", "3")))
                val parts = listOf(TickPart(0.9f, c.success, "2xx"), TickPart(0.08f, p.chart1, "3xx/101"), TickPart(0.02f, c.danger, "5xx"))
                TickMeter(parts, height = 14.dp)
                TickLegend(parts)
                RankBars(listOf(RankItem("/api/v1/feed", "88 次", 1f), RankItem("/api/v1/cf/usage", "31 次", 0.35f), RankItem("/api/v1/mail", "12 次", 0.14f)), p.chart1)
            }
        }
        KitRowGroup {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                BigReadout("近 24 小时", "38", unit = "mAh", note = "约满电的 0.8%")
                FocusBars(
                    listOf(1.2f, 0.8f, 0.6f, 0.5f, 0.5f, 0.4f, 0.6f, 1.8f, 2.6f, 2.1f, 1.9f, 2.4f, 3.1f, 2.2f, 1.7f, 1.9f, 2.0f, 2.5f, 2.9f, 2.3f, 1.6f, 1.4f, 1.1f, 1.5f), p.chart2,
                    labels = List(24) { i -> mapOf(0 to "24h 前", 12 to "12h 前", 23 to "现在")[i].orEmpty() }, fmt = { "%.1f".format(it) }, height = 80.dp,
                )
            }
        }
        KitRowGroup {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                BigReadout("整机电量", "64", unit = "%", note = "亮屏中")
                TrendChart(List(48) { i -> if (i < 20) 92f - i * 1.2f else if (i < 30) 68f + (i - 20) * 2.5f else 93f - (i - 30) * 1.6f }, p.chart2, lo = 0f, hi = 100f, height = 88.dp, unit = "%", ticks = listOf(ChartTick(0f, "02:10"), ChartTick(1f, "现在", now = true)))
            }
        }
    } }
}

/** 搜索页: 返回方块 + 搜索井 + 分组结果 (KitRow, 无分隔线)。 */
@Composable
fun HomeSearchShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().padding(horizontal = 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            TopBarSquare("chevron-left", {}, Modifier.padding(top = 12.dp))
            Field("PR", {}, Modifier.weight(1f).padding(top = 12.dp), lead = { Icon("search", c.textSecondary, 17.dp) }, end = { Icon("x", c.textSecondary, 16.dp) })
        }
        ShotSection("群与会话", 1) { KitRow("运维群", "ops", lead = { PersonLead("运") }, end = { MetaChevron() }) }
        ShotSection("消息 · 本机缓存", 3) {
            KitRow("那个连接池的 PR 我晚上看", "运维群", status = "11-24 21:10", lead = { PersonLead("王") })
            KitRow("PR #412 好了, 你看下", "小王", status = "11-25 10:02", lead = { PersonLead("王") })
            KitRow("pr-412.diff", "运维群", status = "11-26 09:40", lead = { GlassGlyph("file", c.textSecondary) })
        }
    }
}

/** 系统事件详情: PageBar (来源 · 多久前) + 大标题 + 正文 + 底部 次要 / 主键。 */
@Composable
fun EventSheetShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("nas-probe", {}, sub = "3 分钟前")
        Column(Modifier.weight(1f).padding(horizontal = PAGE_MARGIN), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("磁盘使用率超过 90%", c.text, 22, weight = FontWeight.SemiBold, maxLines = 3)
            Paragraph("/data 已用 3.6 TB / 4 TB (91%)。最近 24 小时增长 120 GB, 主要来自 /data/backup。", c.text, 15)
            StatesBlock()
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            HxButton("打开链接", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "external-link")
            HxButton("去消息里看", {}, Modifier.weight(1f), icon = "message-circle")
        }
    }
}
