package com.hengxin.aioa.ui.res

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AdaptiveGrid
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.HomeSpace
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.LiveDot
import com.hengxin.aioa.kit.Meter
import com.hengxin.aioa.kit.Panel
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.hostLabel
import com.hengxin.aioa.ui.FIELD_CPU
import com.hengxin.aioa.ui.FIELD_DISK
import com.hengxin.aioa.ui.KEY_CPU
import com.hengxin.aioa.kit.KitMenuItem
import com.hengxin.aioa.kit.KitMenuBox
import com.hengxin.aioa.ui.MetricsState
import com.hengxin.aioa.ui.ago
import kotlin.math.roundToInt

// 每块砖的最窄宽度: 412 宽手机上钉住 3 / 主机 2 / 空间 3 块一行, 360 窄屏钉住退到 2 块免得截字, 平板与横屏按宽度多排几块
private val PIN_MIN = 112.dp
private val HOST_MIN = 156.dp
private val SPACE_MIN = 96.dp
private val TILE_GAP = 8.dp
private const val MIN_COLS = 2
private const val FIELD_MEM = "mem"
private const val HOT = 90.0
private const val OFF_ALPHA = 0.55f
private const val METER_SEGS = 5
private val PIN_H = 64.dp
private val HOST_H = 120.dp
private val LABEL_W = 30.dp
private val VALUE_W = 36.dp

/** 一台主机的当前读数: 有人在看时用实时点, 否则用快照。 */
internal fun hostValues(state: MetricsState, h: HostCard): Map<String, Double> {
    val live = if (h.online) state.samples[h.subject]?.lastOrNull() else null
    return h.last?.values.orEmpty() + live?.values.orEmpty()
}

/** 砖网格: 按宽度决定一行几块 (每块不窄于 minCell), 不足补空位, 砖等宽; weight 由网格的外层 Box 拿, 砖只 fillMaxWidth。 */
@Composable
private fun <T> Grid(items: List<T>, minCell: Dp, tile: @Composable (T, Modifier) -> Unit) =
    AdaptiveGrid(items, minCell = minCell, gap = TILE_GAP, minCols = MIN_COLS) { tile(it, Modifier.fillMaxWidth()) }

/** 站顶钉住的工具: 手机上 3 个一行 (窄屏 2 个), 64 高; 点开, 长按取消钉住。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PinnedRow(tools: List<PinTool>, onOpen: (PinTool) -> Unit, onUnpin: (PinTool) -> Unit) {
    val c = Aioa.colors
    Grid(tools, PIN_MIN) { t, m ->
        KitMenuBox({ listOf(KitMenuItem("取消钉住") { onUnpin(t) }) }) { hold ->
            Panel(m.height(PIN_H).alpha(if (t.live) 1f else OFF_ALPHA).combinedClickable(onLongClick = hold) { if (t.live) onOpen(t) }) {
                Row(Modifier.padding(horizontal = 12.dp).weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Icon(t.icon, c.text, 20.dp)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(t.title, c.text, 13, weight = FontWeight.Medium)
                        Text(t.status, c.textSecondary, 12)
                    }
                }
            }
        }
    }
}

/** 主机砖 (S12): 手机上半宽 (平板按宽度多排), 至少 120 高, 编号头 "01 NAS" + 探针旧版小标 + 在线点, 每个指标一行: 名 + 5 段表 + 等宽值, 超阈值是 warning。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun HostTiles(state: MetricsState, hosts: List<HostCard>, menu: (HostCard) -> List<KitMenuItem>, open: (String) -> Unit) {
    val c = Aioa.colors
    Grid(hosts.withIndex().toList(), HOST_MIN) { (i, h), m ->
        val v = hostValues(state, h)
        KitMenuBox({ menu(h) }) { hold ->
            Panel(m.heightIn(min = HOST_H).alpha(if (h.online) 1f else OFF_ALPHA).pressable().combinedClickable(onLongClick = hold) { open(h.subject) }) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("%02d %s".format(i + 1, hostLabel(h.hostname, h.subject)), c.text, 11, Modifier.weight(1f), FontWeight.SemiBold)
                        state.probeHost(h).mark?.let { SoftTag(it, c.warning) }
                        if (h.online) LiveDot(c.success, 6.dp)
                    }
                    if (!h.online) Text("离线 · ${ago(h.seen)}", c.textSecondary, 12)
                    else {
                        TileMeter("CPU", v[FIELD_CPU])
                        TileMeter("内存", v[FIELD_MEM])
                        TileMeter("磁盘", v[FIELD_DISK])
                    }
                }
            }
        }
    }
}

@Composable
private fun TileMeter(label: String, pct: Double?) {
    val c = Aioa.colors
    val tone: Color = if ((pct ?: 0.0) >= HOT) c.warning else c.text
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, c.textSecondary, 12, Modifier.width(LABEL_W))
        Meter(((pct ?: 0.0) / PCT).toFloat(), tone, Modifier.weight(1f).height(8.dp), segments = METER_SEGS)
        Text(pct?.let { "${it.roundToInt()}%" } ?: DASH, if (pct != null && pct >= HOT) c.warning else c.text, 12, Modifier.width(VALUE_W))
    }
}

/** 旧版探针 (不发主机卡片) 一行一台, 只有 CPU。 */
@Composable
internal fun LegacyProbes(state: MetricsState, hosts: List<HostCard>) {
    val carded = hosts.map { it.subject }.toSet()
    val legacy = state.probes.filter { it !in carded }
    if (legacy.isEmpty()) return
    val c = Aioa.colors
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        legacy.forEach { s ->
            val cpu = state.series(s, KEY_CPU).lastOrNull()?.second
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LiveDot(c.success, 6.dp)
                Text(s, c.text, 13, Modifier.weight(1f))
                Text(cpu?.let { "旧版探针 · CPU ${it.roundToInt()}%" } ?: "旧版探针", c.textSecondary, 12)
            }
        }
    }
}

/** 空间小砖: 手机上 3 格一行, 插件自己的图标 + 名。 */
@Composable
internal fun SpaceTiles(spaces: List<HomeSpace>, open: (String) -> Unit) {
    val c = Aioa.colors
    Grid(spaces, SPACE_MIN) { s, m ->
        Panel(m.pressable { open(s.id) }) {
            Column(Modifier.fillMaxWidth().padding(vertical = 14.dp, horizontal = 8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(s.icon, c.text, 24.dp)
                Text(s.title, c.text, 12)
            }
        }
    }
}
