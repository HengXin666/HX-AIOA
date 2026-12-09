package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.SEVERITY_CRITICAL
import com.hengxin.aioa.proto.SEVERITY_WARNING
import com.hengxin.aioa.proto.StripRow
import com.hengxin.aioa.proto.dataGroups
import com.hengxin.aioa.proto.mockStripInput
import com.hengxin.aioa.proto.span
import com.hengxin.aioa.proto.stripLine
import com.hengxin.aioa.proto.stripRows

// 铃铛数据道 (#431) 的复刻, 同 App DataLane: 来源小看板 + 未处理事件; 假数据同 Web data-strip-mock
private val SHOT_NOW = System.currentTimeMillis()
private val EVENT_TONE = mapOf(SEVERITY_CRITICAL to DataTone.Critical, SEVERITY_WARNING to DataTone.Warn)
private val EVENT_WORD = mapOf(SEVERITY_CRITICAL to "严重", SEVERITY_WARNING to "警告", "normal" to "正常", "info" to "报告")

private fun shotAgo(ts: Long) = "${span(SHOT_NOW - ts)}前"

internal fun bellRows(quiet: Boolean): List<StripRow> = stripRows(mockStripInput(quiet, SHOT_NOW), SHOT_NOW)

@Composable
internal fun BellDataLane(quiet: Boolean) {
    val input = mockStripInput(quiet, SHOT_NOW)
    KitRowGroup {
        bellRows(quiet).forEach { r ->
            val l = stripLine(r, ::shotAgo)
            SourceLine(l.title, l.sub, l.icon, l.level, l.figs, spark = l.spark, alerts = l.alerts, critical = l.critical, note = l.note, derived = l.derived, onClick = {})
        }
    }
    val groups = dataGroups(input.events)
    if (groups.isEmpty()) return
    SheetLabel("未处理事件", Modifier.padding(top = 8.dp))
    groups.forEach { g ->
        Text(g.group, Aioa.colors.textSecondary, 12, Modifier.padding(start = 8.dp, top = 4.dp), weight = FontWeight.Medium)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            g.items.forEach { e -> DataCard("activity", e.title, EVENT_WORD[e.severity].orEmpty(), meta = shotAgo(e.ts), tone = EVENT_TONE[e.severity] ?: DataTone.Neutral, onClick = {}) }
        }
    }
}
