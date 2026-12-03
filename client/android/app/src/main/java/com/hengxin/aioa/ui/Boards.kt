package com.hengxin.aioa.ui

import kotlin.math.roundToInt
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.Dot
import com.hengxin.aioa.kit.LiveDot
import com.hengxin.aioa.kit.Panel
import com.hengxin.aioa.kit.TickMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.FeedItem
import com.hengxin.aioa.kit.LayerSection
import com.hengxin.aioa.kit.TaskCard
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.Tone
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.ui.settings.CfUsageCard

private const val TASKS_SHOWN = 5

/** "服务器" 看板 (#167): 每台设备一张小卡 (CPU 温度, CPU / 内存 / 磁盘, 最近一段心跳) 与 CF 额度摘要; 细节在资源页, 两边不重复。 */
@Composable
fun ServerBoard(chat: ChatModel, open: (Tab) -> Unit) {
    val c = Aioa.colors
    val hosts = chat.metrics.hosts
    if (hosts.isEmpty()) {
        Card(onClick = { open(Tab.RESOURCES) }) { CardHeader("server", "设备", "还没有探针, 到资源页添加主机") }
    } else {
        Card(onClick = { open(Tab.RESOURCES) }) {
            CardHeader("server", "设备", "${hosts.count { it.online }}/${hosts.size} 在线")
            DeviceGrid(chat.metrics, hosts)
        }
    }
    CfUsageCard()
}

private const val TILE_COLS = 2
private const val TILE_BEATS = 24
private const val FIELD_TEMP = "temp"
private const val FIELD_MEM_PCT = "mem"
private const val WARN = 80.0
private const val HOT = 90.0

/** 设备小卡两列排 (总览服务器看板与资源摘要共用)。 */
@Composable
internal fun DeviceGrid(state: MetricsState, hosts: List<HostCard>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        hosts.chunked(TILE_COLS).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { h -> DeviceTile(state, h, Modifier.weight(1f)) }
                repeat(TILE_COLS - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** 一台设备 (活动卡排法): 状态点 + 名字 + 温度, 三行 "标签 刻度条 百分比", 最近一段心跳。 */
@Composable
private fun DeviceTile(state: MetricsState, h: HostCard, modifier: Modifier) {
    val c = Aioa.colors
    val live = if (h.online) state.samples[h.subject]?.lastOrNull() else null
    val v = h.last?.values.orEmpty() + live?.values.orEmpty()
    fun heat(x: Double) = if (x >= HOT) c.danger else if (x >= WARN) c.warning else c.text
    Panel(modifier) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (h.online) LiveDot(c.success, 6.dp) else Dot(c.textSecondary)
                Spacer(Modifier.width(6.dp))
                Text(h.subject, c.text, 13, Modifier.weight(1f), FontWeight.Medium)
                val t = v[FIELD_TEMP]
                if (!h.online) Text(ago(h.seen), c.textSecondary, 11) else if (t != null) Text("${t.roundToInt()}°C", heat(t), 13)
            }
            if (h.online) listOf("CPU" to FIELD_CPU, "内存" to FIELD_MEM_PCT, "磁盘" to FIELD_DISK).forEach { (label, key) ->
                val x = v[key]
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(label, c.textSecondary, 11, Modifier.width(LABEL_W))
                    TickMeter(listOf(TickPart(((x ?: 0.0) / PCT).toFloat(), x?.let { heat(it) } ?: c.textSecondary)), Modifier.weight(1f), ticks = TILE_TICKS, height = 10.dp)
                    Text(x?.let { "${it.roundToInt()}%" } ?: "-", x?.let { heat(it) } ?: c.textSecondary, 12, Modifier.width(PCT_W))
                }
            }
            beatsNow(h)?.let { HeartbeatBar(it.takeLast(TILE_BEATS), 5.dp, labels = false) }
        }
    }
}

private const val TILE_TICKS = 16
private val LABEL_W = 28.dp
private val PCT_W = 34.dp
