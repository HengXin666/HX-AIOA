package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

// 铃铛数据道 (#574) 的复刻, 同 App DataLane: 未处理告警 (有才出) + 设备卡 + GitHub 热力与概况 + CF 额度环
private const val META_SP = 12

/** 数据页角标: 没确认的严重事件数, 同 App bellDataBadge。 */
internal fun bellDataBadge(quiet: Boolean): String? = if (quiet) null else "1"

@Composable
private fun IconCountShot(icon: String, text: String) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(icon, c.textSecondary, 14.dp)
        Text(text, c.textSecondary, META_SP)
    }
}

@Composable
internal fun BellDataLane(quiet: Boolean) {
    val c = Aioa.colors
    val p = chartPalette()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!quiet) {
            SheetLabel("未处理告警")
            DataCard("activity", "vps-1 磁盘 93%", "严重", meta = "主机探针 · 3 分钟前", caption = "/ 分区剩 2.1 GB", tone = DataTone.Critical, onClick = {})
            DataCard("activity", "CI 失败: HX-AIOA main", "警告", meta = "GitHub · 18 分钟前", caption = "android.yml · 截图任务", tone = DataTone.Warn, onClick = {})
        }
        Card(onClick = {}) {
            CardHeader("server", "设备", "2/2 在线")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                DeviceTileShot("nas-01", "52°C", listOf(36f, 62f, 71f), Modifier.weight(1f))
                DeviceTileShot("vps-1", "41°C", if (quiet) listOf(8f, 41f, 58f) else listOf(8f, 41f, 93f), Modifier.weight(1f))
            }
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon("flame", p.green, 15.dp)
                Text("提交热力", c.text, 15, Modifier.weight(1f))
                Text("近 140 天 · 次", c.textSecondary, META_SP)
            }
            Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                BigNumber("23", "次 本周")
                SoftTag("连续 6 天", c.success)
            }
            Text("最高 11-18 · 31 次 · 近 140 天 亮了 87 天, 共 642 次", c.textSecondary, META_SP)
            HeatCells(GH_HEAT, 7, p.green, Modifier.padding(top = 8.dp), highlight = 136)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("历史提交已覆盖到 2021-03-02", c.textSecondary, 11, Modifier.weight(1f))
                HeatScale(p.green)
            }
        }
        Card(onClick = {}) {
            CardHeader("github", "GitHub")
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                IconCountShot("github", "6 个仓库")
                IconCountShot("git-pull-request", "4 开放 PR")
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Dot(if (quiet) c.success else c.danger)
                Text(if (quiet) "最新 CI 成功 · android.yml · 18 分钟前" else "最新 CI 失败 · android.yml · 18 分钟前", c.textSecondary, META_SP)
            }
        }
        DataCard("gauge", "CF 额度", "41", unit = "%", meta = "今天 · 最高一项", caption = "DO 请求 · 主要来自 hx-aioa", accent = c.warning, tone = DataTone.Ok, onClick = {}) { accent ->
            Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
                RingMeter(listOf(TickPart(0.28f, accent), TickPart(0.13f, p.teal))) { Text("41k", c.text, 12) }
            }
        }
    }
}
