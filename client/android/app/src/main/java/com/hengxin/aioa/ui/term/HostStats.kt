package com.hengxin.aioa.ui.term

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.MetricsState
import kotlin.math.roundToInt

// 与 protocol metric-fields 同名: cpu / mem 是百分比, rx / tx 是 KB/s
private const val FIELD_CPU = "cpu"
private const val FIELD_MEM = "mem"
private const val FIELD_RX = "rx"
private const val FIELD_TX = "tx"
private const val KB = 1024.0
private const val DASH = "-"

private fun pct(v: Double?) = v?.let { "${it.roundToInt()}%" } ?: DASH
private fun rate(kb: Double?) = when {
    kb == null -> DASH
    kb >= KB -> "%.1f MB/s".format(java.util.Locale.US, kb / KB)
    else -> "${kb.roundToInt()} KB/s"
}

/**
 * 侧栏底部 (#206, 与 Web ui/term/HostStats.tsx 同名同内容): 当前标签那台主机的 CPU, 内存, 下行, 上行。
 * 数据来自资源页的实时指标 (终端从资源页打开, 那里在 watch 全部在线主机, 探针每 2 秒推一次)。
 */
@Composable
fun HostStats(metrics: MetricsState, subject: String, modifier: Modifier = Modifier) {
    val now = metrics.samples[subject]?.lastOrNull()?.values.orEmpty()
    Row(modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Stat("cpu", pct(now[FIELD_CPU]))
        Stat("memory-stick", pct(now[FIELD_MEM]))
        Stat("arrow-down", rate(now[FIELD_RX]))
        Stat("arrow-up", rate(now[FIELD_TX]))
    }
}

@Composable
private fun Stat(icon: String, text: String) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(icon, c.textSecondary, 12.dp)
        Text(text, c.textSecondary, 11)
    }
}
