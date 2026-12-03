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

// 复刻 app/.../ui/docker/DockerList, settings/CfUsagePage + CfTimelineSection + CfZonesSection + CfStorageSection 的排法 (布局 v2)
private val CF_CUM = listOf(0f, 1.2f, 2.9f, 4.1f, 6.0f, 8.8f, 11f, 13.5f, 15f)
private val CF_PLAN = listOf(19f, 24f, 30f, 37f)
private val CF_REQ = List(24) { i -> listOf((40 + (i * 37) % 60).toFloat(), (30 + (i * 53) % 90).toFloat()) }

/** Docker 页: 活动卡 + 按 compose 项目分组的 MetaRow。 */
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
        MetaGroup {
            MetaRow("3 / 3 运行中", "/srv/hx-aioa", status = "全部运行", statusColor = c.success, lead = { GlassGlyph("layers") })
            MetaRow("server", "ghcr.io/hx/aioa:latest · :8787", status = "运行中", statusColor = c.success, lead = { GlassGlyph("container", c.success) }, end = { MetaChevron() })
            MetaRow("worker", "ghcr.io/hx/aioa-worker:latest", status = "运行中", statusColor = c.success, lead = { GlassGlyph("container", c.success) }, end = { MetaChevron() })
        }
        SectionTitle("独立容器", count = 2)
        MetaGroup {
            MetaRow("postgres", "postgres:16 · :5432", status = "已停止", lead = { GlassGlyph("container", c.textSecondary) }, end = { MetaChevron() })
            MetaRow("redis", "redis:7", status = "重启中", statusColor = c.warning, lead = { GlassGlyph("container", c.warning) }, end = { MetaChevron() })
        }
    }
}

/** CF 额度页: 额度刻度条, 按时段数据卡, 域名数据卡 + 状态码刻度条, 桶与数据库 MetaRow。 */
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
        MetaGroup {
            MetaRow("aioa-files", "aioa-server · 1,284 个对象 · 近期 312 次操作", value = "2.4 GB", status = "R2", lead = { GlassGlyph("archive") })
            MetaRow("hub", "aioa-server · 近期 9,812 次操作", value = "48.1 MB", status = "D1", lead = { GlassGlyph("hard-drive") })
            MetaRow("api.hengxin.dev", "Worker aioa-server", value = "31.2k", lead = { GlassGlyph("server") },
                end = { TickMeter(listOf(TickPart(0.8f, c.accent)), Modifier.width(44.dp), ticks = 8, height = 12.dp) })
        }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) { Text("服务端缓存 5 分钟", c.textSecondary, 12) }
    }
}
