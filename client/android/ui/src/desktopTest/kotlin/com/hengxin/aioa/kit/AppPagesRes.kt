package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.*

// 复刻 app/.../ui/docker/DockerList, settings/CfUsagePage + CfTimelineSection + CfZonesSection + CfStorageSection 的排法 (布局 v2)
private val CF_CUM = listOf(0f, 1.2f, 2.9f, 4.1f, 6.0f, 8.8f, 11f, 13.5f, 15f)
private val CF_PLAN = listOf(19f, 24f, 30f, 37f)
private val CF_REQ = List(24) { i -> listOf((40 + (i * 37) % 60).toFloat(), (30 + (i * 53) % 90).toFloat()) }

/** Docker 页: 活动卡 + 按 compose 项目分组的 KitRow。 */
@Composable
fun DockerListShot() {
    val c = Aioa.colors
    PageFrame("Docker", {}, sub = "nas-01 · 已连接") {
        val parts = listOf(TickPart(9 / 12f, c.success, "运行中"), TickPart(3 / 12f, c.textSecondary, "已停止"))
        Card {
            BigReadout("容器", "9", unit = "/ 12 运行中", note = "3 个停着")
            TickMeter(parts, ticks = 48)
            TickLegend(parts)
            Readouts(listOf(Readout("Compose 项目", "3"), Readout("独立容器", "2"), Readout("对外端口", "7")), Modifier.padding(top = 8.dp))
        }
        SectionTitle("hx-aioa", count = 3)
        KitRowGroup {
            KitRow("3 / 3 运行中", "/srv/hx-aioa", status = "全部运行", statusColor = c.success, lead = { GlassGlyph("layers") })
            KitRow("server", "ghcr.io/hx/aioa:latest · :8787", status = "运行中", statusColor = c.success, lead = { GlassGlyph("container", c.success) }, end = { MetaChevron() })
            KitRow("worker", "ghcr.io/hx/aioa-worker:latest", status = "运行中", statusColor = c.success, lead = { GlassGlyph("container", c.success) }, end = { MetaChevron() })
        }
        SectionTitle("独立容器", count = 2)
        KitRowGroup {
            KitRow("postgres", "postgres:16 · :5432", status = "已停止", lead = { GlassGlyph("container", c.textSecondary) }, end = { MetaChevron() })
            KitRow("redis", "redis:7", status = "重启中", statusColor = c.warning, lead = { GlassGlyph("container", c.warning) }, end = { MetaChevron() })
        }
    }
}

/** CF 额度页: 额度刻度条, 按时段数据卡, 域名数据卡 + 状态码刻度条, 桶与数据库 KitRow。 */
@Composable
fun CfPageShot() {
    val c = Aioa.colors
    val p = chartPalette()
    PageFrame("CF 额度", {}) {
        ListGroup {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(Modifier.fillMaxWidth()) {
                    Text("Workers 请求", c.text, 15, Modifier.weight(1f))
                    Text("38%", c.text, 15, weight = FontWeight.Medium)
                }
                TickMeter(listOf(TickPart(0.22f, c.accent), TickPart(0.12f, c.success), TickPart(0.04f, c.warning)), ticks = 40, height = 14.dp)
                Text("38,120 / 100,000 次", c.textSecondary, 12)
            }
        }
        DataCard("gauge", "DO 请求", "15.0", unit = "%", meta = "今天", caption = "按当前速度, 预计全天 37%", accent = p.teal) {
            TrendChart(CF_CUM, it, now = 0.68f, plan = CF_PLAN, target = 100f, lo = 0f,
                ticks = listOf(ChartTick(0f, "08:00"), ChartTick(0.68f, "现在", now = true), ChartTick(1f, "08:00")))
        }
        DataCard("globe", "hengxin.dev", "56.2k", unit = "请求", meta = "24 小时 · 每小时", delta = "缓存 41%", caption = "1.2 GB · 威胁 12", accent = p.primary) {
            StackBars(CF_REQ, listOf(it, it.copy(alpha = 0.45f)))
        }
        val st = listOf(TickPart(0.86f, c.success, "2xx"), TickPart(0.09f, c.accent, "3xx"), TickPart(0.04f, c.warning, "4xx"), TickPart(0.01f, c.danger, "5xx"))
        Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            TickMeter(st, ticks = 48, height = 12.dp)
            TickLegend(st)
        }
        KitRowGroup {
            KitRow("aioa-files", "aioa-server · 1,284 个对象 · 近期 312 次操作", value = "2.4 GB", status = "R2", lead = { GlassGlyph("archive") })
            KitRow("hub", "aioa-server · 近期 9,812 次操作", value = "48.1 MB", status = "D1", lead = { GlassGlyph("hard-drive") })
            KitRow("api.hengxin.dev", "Worker aioa-server", value = "31.2k", lead = { GlassGlyph("server") },
                end = { TickMeter(listOf(TickPart(0.8f, c.accent)), Modifier.width(44.dp), ticks = 8, height = 12.dp) })
        }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { Text("服务端缓存 5 分钟", c.textSecondary, 12) }
    }
}

@Composable
internal fun DeviceTileShot(name: String, temp: String, vals: List<Float>, modifier: Modifier) {
    val c = Aioa.colors
    Panel(modifier) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                LiveDot(c.success, 6.dp)
                Text("  $name", c.text, 13, Modifier.weight(1f), FontWeight.Medium)
                Text(temp, c.text, 13)
            }
            listOf("CPU", "内存", "磁盘").forEachIndexed { i, label ->
                val x = vals[i]
                val tone = if (x >= 90f) c.danger else if (x >= 80f) c.warning else c.text
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(label, c.textSecondary, 11, Modifier.width(28.dp))
                    TickMeter(listOf(TickPart(x / 100f, tone)), Modifier.weight(1f), ticks = 16, height = 10.dp)
                    Text("${x.toInt()}%", tone, 12, Modifier.width(34.dp))
                }
            }
        }
    }
}

/** 服务器看板的设备小卡 + 网盘列表 (KitRow) + 传输行。 */
@Composable
fun BoardDriveShot() {
    val c = Aioa.colors
    PageFrame("网盘", {}) {
        Card {
            CardHeader("server", "设备", "2/2 在线")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DeviceTileShot("nas-01", "52°C", listOf(36f, 62f, 82f), Modifier.weight(1f))
                DeviceTileShot("vps-1", "41°C", listOf(8f, 41f, 93f), Modifier.weight(1f))
            }
        }
        KitRowGroup {
            KitRow("正在传输 2 项", "点开看详情", value = "3.2 MB/s", lead = { GlassGlyph("download") }, end = { MetaChevron() })
            TickMeter(listOf(TickPart(0.42f, c.accent)), Modifier.padding(start = 68.dp, end = 16.dp, bottom = 8.dp), ticks = 40, height = 8.dp)
        }
        KitRowGroup {
            KitRow("照片", "2026-12-01 21:04", lead = { GlassGlyph("folder", chartPalette().primary) }, end = { Icon("ellipsis", c.textSecondary, 18.dp) })
            KitRow("周报.pdf", "1.2 MB · 2026-11-30 18:20", lead = { GlassGlyph("file-text") }, end = { Icon("ellipsis", c.textSecondary, 18.dp) })
            KitRow("compose.yaml", "2.1 KB · 2026-11-28 09:12", lead = { GlassGlyph("file") }, end = { Icon("ellipsis", c.textSecondary, 18.dp) })
        }
    }
}
