package com.hengxin.aioa.ui.res

import com.hengxin.hxui.kitClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.AdaptiveGrid
import com.hengxin.hxui.Aioa
import com.hengxin.aioa.kit.HomeSpace
import com.hengxin.hxui.Icon
import com.hengxin.hxui.LiveDot
import com.hengxin.hxui.Panel
import com.hengxin.hxui.Text
import com.hengxin.hxui.pressable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.HostBrief
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.HostFilter
import com.hengxin.aioa.proto.HostSort
import com.hengxin.aioa.proto.HostVals
import com.hengxin.aioa.proto.WallQuery
import com.hengxin.aioa.proto.WallRow
import com.hengxin.aioa.proto.hostSummary
import com.hengxin.aioa.proto.wallView
import com.hengxin.hxui.KitQuiet
import com.hengxin.aioa.proto.hostLabel
import com.hengxin.aioa.ui.KEY_CPU
import com.hengxin.hxui.KitMenuItem
import com.hengxin.hxui.KitMenuBox
import com.hengxin.aioa.ui.MetricsState
import kotlin.math.roundToInt

// 每块砖的最窄宽度: 412 宽手机上钉住 3 / 主机 2 / 空间 3 块一行, 360 窄屏钉住退到 2 块免得截字, 平板与横屏按宽度多排几块
private val PIN_MIN = 112.dp
private val SPACE_MIN = 96.dp
private val TILE_GAP = 8.dp
private const val MIN_COLS = 2
private const val OFF_ALPHA = 0.55f
private val PIN_H = 64.dp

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
            Panel(m.height(PIN_H).alpha(if (t.live) 1f else OFF_ALPHA).kitClickable(onLongClick = hold) { if (t.live) onOpen(t) }) {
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

/** 墙上一台主机要的字段; reported 同 Web isLegacy: 报过任一项主机信息 */
internal fun hostBrief(h: HostCard) = HostBrief(
    h.subject, h.hostname, h.ip, h.os, h.arch, h.pv,
    reported = listOf(h.hostname, h.ip, h.os, h.arch, h.cores, h.memTotal, h.diskTotal, h.bootAt, h.pv).any { it != null },
    bootAt = h.bootAt,
)

internal fun wallRow(state: MetricsState, h: HostCard) = WallRow(hostBrief(h), h.online, HostVals.of(hostValues(state, h)))

/**
 * 主机墙 (#34257 按 dstatus 首页图重写, 与 Web HostBoard + HostSortBar + HostTile 同口径): 节点情况 / 网络情况, 筛选 全部 / 告警 / 离线 / 旧版, 排序条 (方向 + 搜索 + 排序项),
 * 下面是砖 (告警标点某一项打开详情并定位那张走势); 画法在 app/src/pages 的 HostWallView.kt, 这里只接状态。筛选与排序随页面状态保存, 不进网络。
 */
@Composable
internal fun HostWall(state: MetricsState, hosts: List<HostCard>, menu: (HostCard) -> List<KitMenuItem>, open: (String, AlertField?) -> Unit) {
    var filter by rememberSaveable { mutableStateOf<String?>(null) }
    var sort by rememberSaveable { mutableStateOf(HostSort.DEFAULT.name) }
    var q by rememberSaveable { mutableStateOf("") }
    var asc by rememberSaveable { mutableStateOf(false) }
    val query = WallQuery(filter?.let { f -> HostFilter.entries.firstOrNull { it.name == f } }, HostSort.entries.firstOrNull { it.name == sort } ?: HostSort.DEFAULT, q, asc)
    val rows = hosts.map { wallRow(state, it) }
    val shown = wallView(rows, query)
    val byId = hosts.associateBy { it.subject }
    HostWallTop(hostSummary(rows), query, shown.size, { w -> filter = w.filter?.name; sort = w.sort.name; q = w.q; asc = w.asc }, topRx = hostTop(rows) { it.rx }, topTx = hostTop(rows) { it.tx })
    if (shown.isEmpty()) KitQuiet("没有符合的主机", icon = "server")
    else HostTileGrid(
        shown.map { r -> tileOf(r, byId[r.brief.subject]) },
        System.currentTimeMillis(), { s -> byId[s]?.let(menu).orEmpty() }, open,
    )
}

/** 在线主机里某一项最大的那台 (网络情况底行) */
internal fun hostTop(rows: List<WallRow>, f: (HostVals) -> Double?): HostTop? =
    rows.filter { it.online }.mapNotNull { r -> f(r.vals)?.let { HostTop(r.brief.subject, it) } }.maxByOrNull { it.kbps }

internal fun tileOf(r: WallRow, h: HostCard?) = HostTileData(
    r.brief.subject, hostLabel(r.brief.hostname, r.brief.subject), r.online, h?.seen ?: 0L, r.vals, r.face,
    ip = h?.ip, os = h?.os, cores = h?.cores, bootAt = h?.bootAt, avail = h?.avail, beats = h?.beats,
)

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
