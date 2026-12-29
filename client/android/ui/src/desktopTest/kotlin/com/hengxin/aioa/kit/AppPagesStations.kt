package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 复刻 app/.../ui/res (ResStation, ResTiles, ResCfCards, ResHostPage, ResHostTrends) 与 ui/people/ParticipantsPage 的排法
private val HOT_PCT = 90f
private val WARN_PCT = 80f
// 同 App ProbeHost.mark / version: 新版淡色版本号, 可更新 warning, 旧版探针 danger
private val STATION_PROBE = listOf("v18" to false, "v16 可更新" to true, "旧版探针" to true)
private val CF_PCT = listOf(0f, 3f, 7f, 12f, 18f, 22f, 26f, 31f, 35f, 38f, 41f)
private val CPU_SERIES = listOf(12f, 10f, 9f, 9f, 11f, 18f, 24f, 22f, 19f, 21f, 26f, 30f, 28f, 33f, 36f)
internal val STATION_HOSTS = listOf(Triple("nas-01", true, listOf(36f, 62f, 82f)), Triple("vps", true, listOf(8f, 41f, 93f)), Triple("gpu-01", false, listOf(0f, 0f, 0f)))
internal val STATION_PINS = listOf("terminal" to ("nas-01" to "终端 · 在线"), "container" to ("Docker" to "12 个容器"), "terminal" to ("vps" to "终端 · 在线"))

/** 页面里每块砖外面套着长按菜单 (KitMenuBox 是一层 Box), 复刻时同样套一层。 */
@Composable
private fun HoldBox(content: @Composable () -> Unit) = Box { content() }

// 同 App ResTiles.Grid: 按宽度排列数 (每块不窄于 minCell, 至少 2 块), weight 在网格的外层 Box 上
@Composable
private fun <T> Grid(items: List<T>, minCell: androidx.compose.ui.unit.Dp, tile: @Composable (T, Modifier) -> Unit) =
    AdaptiveGrid(items, minCell = minCell, gap = 8.dp, minCols = 2) { tile(it, Modifier.fillMaxWidth()) }

@Composable
private fun TileMeter(label: String, pct: Float) {
    val c = Aioa.colors
    // 同 App ResTiles.usageColor: 80 起 warning, 90 起 danger (#34257)
    val tone = if (pct >= HOT_PCT) c.danger else if (pct >= WARN_PCT) c.warning else c.text
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, c.textSecondary, 12, Modifier.width(30.dp))
        Meter(pct / 100f, tone, Modifier.weight(1f).height(8.dp), segments = 5)
        Text("${pct.toInt()}%", tone, 12, Modifier.width(36.dp))
    }
}

/** S12 资源站根: 钉住, 主机砖, 存储 (网盘 + CF 数据卡), 代码, 空间, 底部分区芯片。 */
@Composable
fun ResourceStationPage() {
    val c = Aioa.colors
    val p = chartPalette()
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            PageBar("资源", {})
            // 同 App StationRoot: 限宽 PAGE_MAX 居中, 第一块小标题不空出一大截
            Column(Modifier.align(Alignment.CenterHorizontally).widthIn(max = PAGE_MAX).padding(start = PAGE_MARGIN, end = PAGE_MARGIN, top = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Column {
                    SectionTitle("钉住", top = SECTION_FIRST)
                    Grid(STATION_PINS, 112.dp) { (icon, t), m ->
                        HoldBox { Panel(m.height(64.dp)) {
                            Row(Modifier.padding(horizontal = 12.dp).weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                Icon(icon, c.text, 20.dp)
                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(t.first, c.text, 13, weight = FontWeight.Medium)
                                    Text(t.second, c.textSecondary, 12)
                                }
                            }
                        } }
                    }
                }
                Column {
                    SectionTitle("主机 · 3 台", action = "添加")
                    // 同 App ResTiles.HostSummary
                    Row(Modifier.padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        listOf(c.success to "2 在线", c.textSecondary to "1 离线", c.danger to "1 告警").forEach { (tone, t) ->
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) { LiveDot(tone, 6.dp); Text(t, c.text, 12) }
                        }
                        Text("↓1.2M/s ↑356.0K/s", c.textSecondary, 12, Modifier.weight(1f))
                    }
                    Grid(STATION_HOSTS.withIndex().toList(), 156.dp) { (i, h), m ->
                        HoldBox { Panel(m.heightIn(min = 120.dp)) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text("%02d %s".format(i + 1, h.first.uppercase()), c.text, 11, Modifier.weight(1f), FontWeight.SemiBold)
                                    val (pv, warn) = STATION_PROBE[i]
                                    if (warn) SoftTag(pv, if (i == 2) c.danger else c.warning) else Text(pv, c.textSecondary, 11)
                                    if (h.second) LiveDot(c.success, 6.dp)
                                }
                                if (!h.second) {
                                    Text("离线 · 3 小时前", c.textSecondary, 12)
                                    Text("最后 CPU 4% · 内存 38% · 磁盘 92%", c.textSecondary, 11)
                                }
                                else { TileMeter("CPU", h.third[0]); TileMeter("内存", h.third[1]); TileMeter("磁盘", h.third[2]) }
                            }
                        } }
                    }
                }
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SectionTitle("存储")
                    ListGroup { HomeRow("网盘", "文件, 传输与预览", lead = { Glyph("hard-drive") }, end = { Icon("chevron-right", c.textSecondary, 16.dp) }) }
                    DataCard("gauge", "CF 额度", "41", unit = "%", meta = "今天", delta = "预计 78%", tone = DataTone.Ok, caption = "DO 请求 · 08:00 重置", accent = p.amber, onClick = {}) {
                        TrendChart(CF_PCT, it, now = 0.55f, plan = listOf(50f, 59f, 68f, 78f), target = 100f, lo = 0f, hi = 100f,
                            ticks = listOf(ChartTick(0f, "08"), ChartTick(0.55f, "现在", now = true), ChartTick(1f, "08")))
                    }
                }
            }
        }
        Row(Modifier.align(Alignment.BottomCenter).widthIn(max = PAGE_MAX).fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("钉住", "主机", "存储", "代码", "空间").forEachIndexed { i, s -> Chip(s, i == 0) {} }
        }
    }
}

/** S12 L3 主机详情: 页头 + 分段 + 活动卡 + 数据卡 + 设置行。 */
// 24 小时心跳, 每格 24 分钟 (同 App ResHostTrends): 开头没数据, 两格延迟大, 一格失联
private val HOST_UPTIME = List(60) { i -> when { i < 6 -> CellStatus.NoData; i == 21 || i == 22 -> CellStatus.Degraded; i == 40 -> CellStatus.Down; else -> CellStatus.Up } }

@Composable
fun HostDetailPage() {
    val c = Aioa.colors
    val p = chartPalette()
    PageFrame("nas-01", {}, sub = "在线 · 192.168.1.10 · Debian 13 · 探针 v42", action = PageAction("钉住终端", "pin") {}) {
        Tabs(listOf(TabItem("ov", "概览"), TabItem("plug", "插件")), "ov", {}, Modifier.fillMaxWidth())
        Card {
            BigReadout("CPU", "36.4", unit = "%", note = "空闲 · 4 核 · 负载 1.42", sizeSp = DATA_VALUE_SP, tone = DataTone.Ok)
            TickMeter(listOf(TickPart(0.364f, DataTone.Ok.color())), ticks = 60, height = STATUS_H, gap = STATUS_GAP)
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    BigReadout("内存", "9.9", unit = "/ 16 GB", note = "还剩 6.1 GB", sizeSp = DATA_VALUE_SP, tone = DataTone.Ok)
                    TickMeter(listOf(TickPart(0.62f, DataTone.Ok.color())), ticks = 30, height = 10.dp, gap = STATUS_GAP)
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    BigReadout("磁盘", "3.3", unit = "/ 4 TB", note = "还剩 0.7 TB", sizeSp = DATA_VALUE_SP, tone = DataTone.Warn)
                    TickMeter(listOf(TickPart(0.82f, DataTone.Warn.color())), ticks = 30, height = 10.dp, gap = STATUS_GAP)
                }
            }
            Readouts(listOf(Readout("下行", "104 KB/s"), Readout("上行", "44 KB/s"), Readout("在线率", "99.8%"), Readout("已运行", "12 天")), Modifier.padding(top = 8.dp))
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("更新探针", {}, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "refresh-cw")
                HxButton("打开终端", {}, Modifier.weight(1f), icon = "terminal")
            }
        }
        DataCard("cpu", "CPU", "36", unit = "%", meta = "最近", delta = "↑ 57%", tone = DataTone.Ok, caption = "均值 21 · 峰值 36", accent = p.teal) {
            TrendChart(CPU_SERIES, it, avg = 21f, band = ChartBand(0f, 0.28f, "空闲"), step = true, lo = 0f, hi = 40f, unit = "%", ticks = listOf(ChartTick(0f, "14:02"), ChartTick(1f, "现在", now = true)))
        }
        DataCard("activity", "在线", "98.3", unit = "%", meta = "24 小时", tone = DataTone.Warn, caption = "现在在线 · 每格 24 分钟", accent = p.green, chartBelow = true) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusCells(HOST_UPTIME, ticks = listOf(ChartTick(0f, "昨天 16:00"), ChartTick(1f, "现在", now = true)))
                StatusLegend(HOST_UPTIME)
            }
        }
    }
}

/** 同 App AgentFace: 认得出品牌画品牌, 否则主人设的图 (截图里用程序画的色块, 不画通用机器人图标)。 */
@Composable
private fun AgentFace(name: String, photo: Int) {
    val brand = brandOf(name)
    if (brand != null) BrandAvatar(brand, META_LEAD) else KitAvatar(name, META_LEAD, Face.Agent(null, samplePhoto(photo)))
}

/** S13 参与者站 (Agent 分段): KitRowGroup 名录 + 分段贴底。 */
@Composable
fun ParticipantsPageShot() {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize()) {
        PageBar("参与者", {}, actions = { TopBarRound("search", false) {}; TopBarRound("plus", false) {} })
        Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
            // 同 App AgentEntries: Agent 任务与云 Agent 两行入口
            KitRowGroup {
                KitRow("Agent 任务", "2 个运行中", lead = { GlassGlyph("list-checks") }, end = { MetaChevron() })
                KitRow("云 Agent", "云端账号与对话", lead = { AgentFace("云 Agent", 11) }, end = { MetaChevron() })
            }
            KitRowGroup {
                KitRow("Codex", "云 Agent · 审 PR #231", value = "HX-AIOA 开发", status = "运行中", valueColor = c.textSecondary, statusColor = c.success, lead = { AgentFace("Codex", 0) })
                KitRow("Claude", "云 Agent · 每天 09:00", value = "HX-AIOA 开发", status = "待命", valueColor = c.textSecondary, lead = { AgentFace("Claude", 0) })
                KitRow("巡检", "插件 Agent · 每小时", value = "家里服务器", status = "约 12 分钟后", valueColor = c.textSecondary, lead = { AgentFace("巡检", 5) })
                KitRow("DSH", "云 Agent · 等它重新接入", value = "运维", status = "掉线", valueColor = c.textSecondary, statusColor = c.warning, lead = { AgentFace("DSH", 0) })
                KitRow("价格监控", "插件 Agent · 每 6 小时", value = "价格监控", status = "待命", valueColor = c.textSecondary, lead = { AgentFace("价格监控", 7) })
            }
        }
        Tabs(
            listOf(TabItem("PEOPLE", "人", badge = 4), TabItem("AGENTS", "Agent", badge = 5), TabItem("SOURCES", "来源", badge = 6)),
            "AGENTS", {}, Modifier.fillMaxWidth().padding(horizontal = PAGE_MARGIN, vertical = 8.dp),
        )
    }
}
