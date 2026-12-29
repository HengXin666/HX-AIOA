package com.hengxin.aioa.ui.res

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.HostFace
import com.hengxin.aioa.proto.HostFilter
import com.hengxin.aioa.proto.HostPoints
import com.hengxin.aioa.proto.HostSort
import com.hengxin.aioa.proto.HostState
import com.hengxin.aioa.proto.HostSum
import com.hengxin.aioa.proto.HostVals
import com.hengxin.aioa.proto.ProbeKind
import com.hengxin.aioa.proto.USAGE_HOT
import com.hengxin.aioa.proto.USAGE_WARN
import com.hengxin.aioa.proto.WallQuery
import com.hengxin.aioa.proto.alertText
import com.hengxin.aioa.proto.pctOf
import com.hengxin.aioa.proto.rateOf
import com.hengxin.aioa.proto.sinceOf
import com.hengxin.hxui.AdaptiveGrid
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Field
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitMenuBox
import com.hengxin.hxui.KitMenuItem
import com.hengxin.hxui.KitSegment
import com.hengxin.hxui.ListGroup
import com.hengxin.hxui.LiveDot
import com.hengxin.hxui.Meter
import com.hengxin.hxui.Panel
import com.hengxin.hxui.Point
import com.hengxin.hxui.SoftTag
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.pointerTap

// 主机墙 (#167 探针样式 v3, 对照 Web HostSummary / host-parts AlertChip / ProbeCard): 顶部总览 (数字能点, 点了按它筛) + 筛选 / 搜索 / 排序,
// 主机砖带告警标 (点某一项打开详情并定位到那张走势); App 与桌面截图共用这一份画法, 状态在 app/src/main 的 ResStation / ResTiles
private val HOST_MIN = 156.dp
private val HOST_H = 120.dp
private val GRID_GAP = 8.dp
private val STAT_MIN = 64.dp
private val LABEL_W = 30.dp
private val VALUE_W = 44.dp
private const val TILE_COLS = 2
private const val OFFLINE_ALPHA = 0.55f
private const val METER_SEGS = 5
private const val FULL_PCT = 100.0
private const val SEARCH = "搜索名字 / IP / 系统"

/** 一块砖要画的: 名字 (与主机卡同写法), 在线, 最后在线, 读数, 状态 (探针版本与告警)。 */
data class HostTileData(val subject: String, val label: String, val online: Boolean, val seen: Long, val vals: HostVals, val face: HostFace)

/** 墙顶: 一排总览数字 (切点 ui.res.hosts.summary) + 筛选标签, 搜索与排序 (切点 ui.res.hosts.filter)。 */
@Composable
fun HostWallTop(sum: HostSum, query: WallQuery, shown: Int, onQuery: (WallQuery) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Point(HostPoints.SUMMARY) { HostSumRow(sum, query, onQuery) }
        Point(HostPoints.FILTER) { HostFilterRow(sum, query, shown, onQuery) }
    }
}

@Composable
private fun HostSumRow(sum: HostSum, query: WallQuery, onQuery: (WallQuery) -> Unit) {
    val c = Aioa.colors
    val alertTone = when {
        sum.hot > 0 -> c.danger
        sum.alerts > 0 -> c.warning
        else -> c.textSecondary
    }
    // filter: null 是 "主机" (清掉筛选与搜索), 没给是不可点 (在线)
    data class Stat(val value: String, val label: String, val tone: Color?, val pick: (() -> Unit)?, val on: Boolean)
    fun toggle(f: HostFilter) = onQuery(query.copy(filter = if (query.filter == f) null else f))
    val stats = listOf(
        Stat("${sum.total}", "主机", null, { onQuery(query.copy(filter = null, q = "")) }, query.filter == null && query.q.isEmpty()),
        Stat("${sum.online}", "在线", c.success, null, false),
        Stat("${sum.offline}", "离线", c.textSecondary, { toggle(HostFilter.OFFLINE) }, query.filter == HostFilter.OFFLINE),
        Stat("${sum.alerts}", "告警", alertTone, { toggle(HostFilter.ALERT) }, query.filter == HostFilter.ALERT),
        Stat("${sum.old}", "旧版", if (sum.old > 0) c.warning else c.textSecondary, { toggle(HostFilter.OLD) }, query.filter == HostFilter.OLD),
    )
    ListGroup {
        AdaptiveGrid(stats, minCell = STAT_MIN, gap = 0.dp, minCols = stats.size) { s ->
            Column(
                Modifier.fillMaxWidth().then(if (s.pick != null) Modifier.kitClickable(onClick = s.pick) else Modifier).padding(vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(s.value, if (s.on) c.accent else c.text, 18, weight = FontWeight.SemiBold)
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    s.tone?.let { LiveDot(it, 6.dp) }
                    Text(s.label, if (s.on) c.text else c.textSecondary, 12, weight = if (s.on) FontWeight.Medium else FontWeight.Normal)
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LiveDot(c.accent, 6.dp)
            Text("网络 (在线合计)", c.textSecondary, 12)
            Text("↓ ${rateOf(sum.rx)}  ↑ ${rateOf(sum.tx)}", c.text, 13, Modifier.weight(1f), FontWeight.Medium)
        }
    }
}

@Composable
private fun HostFilterRow(sum: HostSum, query: WallQuery, shown: Int, onQuery: (WallQuery) -> Unit) {
    val c = Aioa.colors
    val count = mapOf(HostFilter.ALERT to sum.alerts, HostFilter.OFFLINE to sum.offline, HostFilter.OLD to sum.old)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        KitChips(
            HostFilter.entries, { it == query.filter }, { it.label }, { f -> onQuery(query.copy(filter = if (query.filter == f) null else f)) },
            all = "全部 ${sum.total}", allOn = query.filter == null, onAll = { onQuery(query.copy(filter = null)) }, count = { count[it] },
        )
        Field(query.q, { onQuery(query.copy(q = it)) }, Modifier.fillMaxWidth(), placeholder = SEARCH, lead = { Icon("search", c.textSecondary, 16.dp) })
        KitSegment(HostSort.entries, query.sort, { it.short }, { onQuery(query.copy(sort = it)) }, fill = true)
        if (query.filter != null || query.q.isNotEmpty()) Text("显示 $shown / ${sum.total} 台", c.textSecondary, 12)
    }
}

/** 告警标 (切点 ui.res.hosts.alert): 只按最新读数, 每项一个小标, 点哪一项进详情并定位到那张走势; 离线主机给 "离线 3 小时"。 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HostAlertChip(face: HostFace, seen: Long, now: Long, onOpen: (AlertField?) -> Unit, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    Point(HostPoints.ALERT) {
        if (face.state == HostState.OFFLINE) {
            Box(modifier.pointerTap { onOpen(null) }) { SoftTag("离线 ${sinceOf(seen, now)}", c.textSecondary) }
            return@Point
        }
        if (face.alerts.isEmpty()) return@Point
        FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            face.alerts.forEach { a -> Box(Modifier.pointerTap { onOpen(a.field) }) { SoftTag(alertText(a), if (a.hot) c.danger else c.warning) } }
        }
    }
}

/** 读数配色 (与 Web usageTone 同口径): 80 起 warning, 90 起 danger。 */
@Composable
private fun usageColor(pct: Double?): Color {
    val c = Aioa.colors
    return when {
        pct == null -> c.text
        pct >= USAGE_HOT -> c.danger
        pct >= USAGE_WARN -> c.warning
        else -> c.text
    }
}

/**
 * 主机砖 (切点 ui.res.hosts.card): 手机上半宽, 编号头 "01 NAS" + 探针版本小标 (新版淡色 v18, 可更新 warning, 旧版探针 danger) + 在线点,
 * 告警标, 每个指标一行 (名 + 5 段表 + 值, 80 起 warning 90 起 danger); 离线写最后快照; 还没读数写一句。点开详情, 长按菜单。
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HostTileGrid(tiles: List<HostTileData>, now: Long, menu: (String) -> List<KitMenuItem>, open: (String, AlertField?) -> Unit) {
    val c = Aioa.colors
    AdaptiveGrid(tiles.withIndex().toList(), minCell = HOST_MIN, gap = GRID_GAP, minCols = TILE_COLS) { (i, t) ->
        Point(HostPoints.CARD) {
            KitMenuBox({ menu(t.subject) }) { hold ->
                Panel(Modifier.fillMaxWidth().heightIn(min = HOST_H).alpha(if (t.online) 1f else OFFLINE_ALPHA).kitClickable(onLongClick = hold) { open(t.subject, null) }) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("%02d %s".format(i + 1, t.label), c.text, 11, Modifier.weight(1f), FontWeight.SemiBold)
                            val p = t.face.probe
                            if (p.kind == ProbeKind.CURRENT) Text(p.text, c.textSecondary, 11)
                            if (t.online) LiveDot(c.success, 6.dp)
                        }
                        // 可更新 / 旧版小标单占一行, 半宽砖上不挤掉主机名 (#2316)
                        when (t.face.probe.kind) {
                            ProbeKind.STALE -> SoftTag(t.face.probe.text, c.warning)
                            ProbeKind.LEGACY -> SoftTag(t.face.probe.text, c.danger)
                            else -> Unit
                        }
                        HostAlertChip(t.face, t.seen, now, { f -> open(t.subject, f) })
                        when (t.face.state) {
                            HostState.OFFLINE -> {
                                val v = t.vals
                                if (v.cpu != null || v.mem != null || v.disk != null) Text("快照 CPU ${pctOf(v.cpu)} · 内存 ${pctOf(v.mem)} · 磁盘 ${pctOf(v.disk)}", c.textSecondary, 11, maxLines = 2)
                            }
                            HostState.EMPTY -> Text("在线, 等探针首次推送读数", c.textSecondary, 12, maxLines = 2)
                            HostState.ONLINE -> {
                                TileMeter("CPU", t.vals.cpu)
                                TileMeter("内存", t.vals.mem)
                                TileMeter("磁盘", t.vals.disk)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TileMeter(label: String, pct: Double?) {
    val c = Aioa.colors
    val tone = usageColor(pct)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, c.textSecondary, 12, Modifier.width(LABEL_W))
        Meter(((pct ?: 0.0) / FULL_PCT).toFloat(), tone, Modifier.weight(1f).height(8.dp), segments = METER_SEGS)
        Text(pctOf(pct), tone, 12, Modifier.width(VALUE_W))
    }
}
