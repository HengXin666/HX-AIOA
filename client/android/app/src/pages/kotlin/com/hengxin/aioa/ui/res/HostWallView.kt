package com.hengxin.aioa.ui.res

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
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
import com.hengxin.aioa.proto.ipFamily
import com.hengxin.aioa.proto.loadPct
import com.hengxin.aioa.proto.mbpsOf
import com.hengxin.aioa.proto.pctOf
import com.hengxin.aioa.proto.sinceOf
import com.hengxin.aioa.proto.upShort
import com.hengxin.hxui.AdaptiveGrid
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Field
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitMenuBox
import com.hengxin.hxui.KitMenuItem
import com.hengxin.hxui.Panel
import com.hengxin.hxui.Point
import com.hengxin.hxui.SoftTag
import com.hengxin.hxui.Text
import com.hengxin.hxui.chartPalette
import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.pointerTap

// 主机墙 (#34257 按 dstatus 首页图全部重写, 与 Web HostBoard / HostSortBar / HostTile 同结构同字段):
// 节点情况 (总节点 / 在线 / 离线) + 网络情况 (在线合计 ↓↑ Mbps), 筛选胶囊, 排序条 (方向 + 搜索 + 排序项), 主机卡 (卡头 名称 + IPv4/6 + 系统 + 在线点;
// 2 列指标 CPU / 内存 / 磁盘 / 负载 + 细条; ↓↑ 网速; 24h 心跳细格 + 在线率; 卡脚 在线 N天 + 探针版本; 告警标)。手机一行一张卡 (dstatus 手机也是单列), 平板按宽度多列。
// 图里没数据的 (国旗 / 月度 / 累计流量 / 延迟 / 丢包 / 到期 / 剩余价值 / 标签 / 地球) 不画; App 与桌面截图共用这一份画法, 状态在 app/src/main 的 ResTiles
private val CARD_MIN = 300.dp
private val GRID_GAP = 10.dp
private val BAR_H = 6.dp
private val BEAT_H = 8.dp
private const val OFFLINE_ALPHA = 0.55f
private const val FULL_PCT = 100.0
private const val SEARCH = "搜索名字 / IP / 系统"
private const val STRIPE_ALPHA = 0.06f
private val STRIPE_GAP = 14.dp

/** 一张主机卡要画的 (字段同 Web HostTile 用到的 HostCard): 名字, 在线, 最后在线, 读数, 状态, 与卡上画的主机信息。 */
data class HostTileData(
    val subject: String,
    val label: String,
    val online: Boolean,
    val seen: Long,
    val vals: HostVals,
    val face: HostFace,
    val ip: String? = null,
    val os: String? = null,
    val cores: Int? = null,
    val bootAt: Long? = null,
    val avail: Double? = null,
    val beats: String? = null,
)

/** 在线主机里某一项最大的那台 (网络情况底行) */
data class HostTop(val name: String, val kbps: Double)

/** 墙顶: 节点情况 + 网络情况 (切点 ui.res.hosts.summary), 筛选胶囊与排序条 (切点 ui.res.hosts.filter)。 */
@Composable
fun HostWallTop(sum: HostSum, query: WallQuery, shown: Int, onQuery: (WallQuery) -> Unit, modifier: Modifier = Modifier, topRx: HostTop? = null, topTx: HostTop? = null) {
    Column(modifier.fillMaxWidth().padding(bottom = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Point(HostPoints.SUMMARY) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                NodePanel(sum, query, onQuery)
                NetPanel(sum, topRx, topTx)
            }
        }
        Point(HostPoints.FILTER) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FilterChips(sum, query, onQuery)
                SortPanel(query, shown, sum.total, onQuery)
            }
        }
    }
}

@Composable
private fun PanelHead(icon: String, title: String, right: @Composable RowScope.() -> Unit = {}) {
    val c = Aioa.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.size(26.dp).border(1.dp, c.border, RoundedCornerShape(8.dp)), contentAlignment = Alignment.Center) { Icon(icon, chartPalette().primary, 15.dp) }
        Text(title, c.text, 15, Modifier.weight(1f), FontWeight.SemiBold)
        right()
    }
}

@Composable
private fun NodePanel(sum: HostSum, query: WallQuery, onQuery: (WallQuery) -> Unit) {
    val c = Aioa.colors
    Panel(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            PanelHead("activity", "节点情况")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NodeTile(Modifier.weight(1f), "${sum.total}", "总节点", c.text, false) { onQuery(query.copy(filter = null, q = "")) }
                NodeTile(Modifier.weight(1f), "${sum.online}", "在线节点", c.success, false, null)
                NodeTile(Modifier.weight(1f), "${sum.offline}", "离线节点", c.danger, query.filter == HostFilter.OFFLINE) {
                    onQuery(query.copy(filter = if (query.filter == HostFilter.OFFLINE) null else HostFilter.OFFLINE))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("告警 ${sum.alerts} 台", if (sum.hot > 0) c.danger else if (sum.alerts > 0) c.warning else c.textSecondary, 12)
                Text("旧版探针 ${sum.old} 台", if (sum.old > 0) c.warning else c.textSecondary, 12)
            }
        }
    }
}

@Composable
private fun NodeTile(modifier: Modifier, value: String, label: String, tone: Color, on: Boolean, onClick: (() -> Unit)?) {
    val c = Aioa.colors
    val shape = RoundedCornerShape(10.dp)
    Column(
        modifier.clip(shape).background(c.surfaceAlt).then(if (on) Modifier.border(1.dp, c.accent, shape) else Modifier)
            .then(if (onClick != null) Modifier.kitClickable(onClick = onClick) else Modifier).padding(vertical = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text(value, tone, 22, weight = FontWeight.SemiBold)
        Text(label, c.textSecondary, 11)
    }
}

@Composable
private fun NetPanel(sum: HostSum, topRx: HostTop?, topTx: HostTop?) {
    val c = Aioa.colors
    val pal = chartPalette()
    Panel(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            PanelHead("arrow-up", "网络情况") { Text("在线 ${sum.online} 台合计", c.textSecondary, 11) }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SpeedTile(Modifier.weight(1f), "↓", sum.rx, pal.green)
                SpeedTile(Modifier.weight(1f), "↑", sum.tx, pal.primary)
            }
            fun top(label: String, t: HostTop?) = if (t == null) "$label -" else mbpsOf(t.kbps).let { (n, u) -> "$label ${t.name} $n $u" }
            Text("${top("下载最多", topRx)}   ${top("上传最多", topTx)}", c.textSecondary, 11, maxLines = 1)
        }
    }
}

@Composable
private fun SpeedTile(modifier: Modifier, arrow: String, kbps: Double, tone: Color) {
    val c = Aioa.colors
    val (n, u) = mbpsOf(kbps)
    Row(modifier.clip(RoundedCornerShape(10.dp)).background(c.surfaceAlt).padding(horizontal = 12.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(arrow, tone, 16, weight = FontWeight.SemiBold)
        Spacer(Modifier.weight(1f))
        Text(n, c.text, 19, weight = FontWeight.SemiBold)
        Text(" $u", c.textSecondary, 10)
    }
}

@Composable
private fun FilterChips(sum: HostSum, query: WallQuery, onQuery: (WallQuery) -> Unit) {
    val count = mapOf(HostFilter.ALERT to sum.alerts, HostFilter.OFFLINE to sum.offline, HostFilter.OLD to sum.old)
    KitChips(
        HostFilter.entries, { it == query.filter }, { it.label }, { f -> onQuery(query.copy(filter = if (query.filter == f) null else f)) },
        all = "全部 ${sum.total}", allOn = query.filter == null, onAll = { onQuery(query.copy(filter = null)) }, count = { count[it] },
    )
}

/** 排序条: [排序 <项> ↓] (点了换方向, 默认排序没有方向) + 搜索, 下面排序项 (只列有数据的)。实时排序与卡片 / 列表切换在 Web; 手机只有卡片, 读数变了照最新排 */
@Composable
private fun SortPanel(query: WallQuery, shown: Int, total: Int, onQuery: (WallQuery) -> Unit) {
    val c = Aioa.colors
    Panel(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val dir = if (query.sort == HostSort.DEFAULT) "" else if (query.asc) " ↑" else " ↓"
                Box(
                    Modifier.clip(RoundedCornerShape(8.dp)).border(1.dp, c.border, RoundedCornerShape(8.dp))
                        .then(if (query.sort != HostSort.DEFAULT) Modifier.kitClickable { onQuery(query.copy(asc = !query.asc)) } else Modifier)
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                ) { Text("排序 ${query.sort.label}$dir", c.info, 12, weight = FontWeight.Medium) }
                Field(query.q, { onQuery(query.copy(q = it)) }, Modifier.weight(1f), placeholder = SEARCH, lead = { Icon("search", c.textSecondary, 16.dp) })
            }
            KitChips(HostSort.entries, { it == query.sort }, { it.label }, { s -> onQuery(query.copy(sort = s, asc = false)) })
            if (query.filter != null || query.q.isNotEmpty()) Text("显示 $shown / $total 台", c.textSecondary, 12)
        }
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

/** 读数文字配色 (与 Web usageTone 同口径): 80 起 warning, 90 起 danger, 否则正文色。 */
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

/** 主机卡网格 (切点 ui.res.hosts.card): 手机一行一张, 点开详情, 长按菜单。 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HostTileGrid(tiles: List<HostTileData>, now: Long, menu: (String) -> List<KitMenuItem>, open: (String, AlertField?) -> Unit) {
    AdaptiveGrid(tiles, minCell = CARD_MIN, gap = GRID_GAP, minCols = 1) { t ->
        Point(HostPoints.CARD) {
            KitMenuBox({ menu(t.subject) }) { hold ->
                Panel(Modifier.fillMaxWidth().kitClickable(onLongClick = hold) { open(t.subject, null) }) {
                    HostTileBody(t, now) { f -> open(t.subject, f) }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HostTileBody(t: HostTileData, now: Long, open: (AlertField?) -> Unit) {
    val c = Aioa.colors
    val pal = chartPalette()
    val off = t.face.state == HostState.OFFLINE
    val stripe = c.textSecondary.copy(alpha = STRIPE_ALPHA)
    Column(
        Modifier.fillMaxWidth().then(if (off) Modifier.drawBehind {
            val gap = STRIPE_GAP.toPx()
            var x = -size.height
            while (x < size.width) {
                drawLine(stripe, Offset(x, size.height), Offset(x + size.height, 0f), strokeWidth = gap / 2)
                x += gap
            }
        } else Modifier).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(t.label, c.text, 14, Modifier.weight(1f, fill = false), FontWeight.SemiBold, maxLines = 1)
            Icon("external-link", c.textSecondary, 12.dp)
            ipFamily(t.ip)?.let { ip ->
                Box(Modifier.clip(RoundedCornerShape(5.dp)).background(pal.primary.copy(alpha = 0.14f)).border(1.dp, pal.primary.copy(alpha = 0.45f), RoundedCornerShape(5.dp)).padding(horizontal = 5.dp, vertical = 1.dp)) {
                    Text(ip, pal.primary, 10, weight = FontWeight.Medium)
                }
            }
            t.os?.split(' ', '/')?.firstOrNull()?.takeIf { it.isNotEmpty() }?.let { Text(it, c.textSecondary, 11, maxLines = 1) }
            Box(Modifier.size(7.dp).clip(RoundedCornerShape(50)).background(if (off) c.textSecondary else if (t.face.state == HostState.EMPTY) c.warning else c.success))
            Spacer(Modifier.weight(1f))
        }
        Column(Modifier.alpha(if (off) OFFLINE_ALPHA else 1f), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                TileMeter(Modifier.weight(1f), "CPU", pctOf(t.vals.cpu), t.vals.cpu, pal.primary)
                TileMeter(Modifier.weight(1f), "内存", pctOf(t.vals.mem), t.vals.mem, pal.accent)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                TileMeter(Modifier.weight(1f), "磁盘", pctOf(t.vals.disk), t.vals.disk, pal.green)
                TileMeter(Modifier.weight(1f), "负载", t.vals.load?.let { "%.2f".format(java.util.Locale.US, it) } ?: "-", loadPct(t.vals.load, t.cores), pal.teal, usageTone = false)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                TileRate(Modifier.weight(1f), "↓", t.vals.rx, pal.green)
                TileRate(Modifier.weight(1f), "↑", t.vals.tx, pal.primary)
            }
            TileBeats(t.beats, t.avail)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.border))
        Row(verticalAlignment = Alignment.CenterVertically) {
            val up = if (off) "-" else upShort(t.bootAt, now)
            Text("在线", c.textSecondary, 12)
            Spacer(Modifier.weight(1f))
            Text(up, if (up == "-") c.textSecondary else c.info, 12, weight = FontWeight.SemiBold)
            Box(Modifier.padding(horizontal = 12.dp).width(1.dp).height(12.dp).background(c.border))
            Text("探针", c.textSecondary, 12)
            Spacer(Modifier.weight(1f))
            val p = t.face.probe
            val pc = when (p.kind) {
                ProbeKind.CURRENT -> c.success
                ProbeKind.STALE -> c.warning
                ProbeKind.LEGACY -> c.danger
                else -> c.textSecondary
            }
            Text(p.text, pc, 12, weight = FontWeight.SemiBold)
        }
        if (off || t.face.alerts.isNotEmpty()) HostAlertChip(t.face, t.seen, now, open)
    }
}

/** 一格指标: 名字 + 右边读数, 下面 6dp 细条; 条按项着色, 到 80 黄 90 红 (负载按占核数, 只换条色不标字) */
@Composable
private fun TileMeter(modifier: Modifier, label: String, value: String, pct: Double?, color: Color, usageTone: Boolean = true) {
    val c = Aioa.colors
    val bar = when {
        pct == null -> null
        pct >= USAGE_HOT -> c.danger
        pct >= USAGE_WARN -> c.warning
        else -> color
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, c.textSecondary, 12, Modifier.weight(1f))
            Text(value, if (usageTone) usageColor(pct) else c.text, 12, weight = FontWeight.SemiBold)
        }
        Box(Modifier.fillMaxWidth().height(BAR_H).clip(RoundedCornerShape(50)).background(c.surfaceAlt)) {
            if (bar != null) Box(Modifier.fillMaxWidth((pct!!.coerceIn(2.0, FULL_PCT) / FULL_PCT).toFloat()).fillMaxHeight().clip(RoundedCornerShape(50)).background(bar))
        }
    }
}

@Composable
private fun TileRate(modifier: Modifier, arrow: String, kbps: Double?, tone: Color) {
    val c = Aioa.colors
    val (n, u) = mbpsOf(kbps)
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(arrow, c.textSecondary, 13)
        Spacer(Modifier.weight(1f))
        Text(n, if (kbps == null) c.textSecondary else tone, 15, weight = FontWeight.SemiBold)
        if (u.isNotEmpty()) Text(" $u", c.textSecondary, 10)
    }
}

/** 24 小时心跳细格 + 在线率 (图里的延迟 / 丢包条我们没数据, 用探针心跳, 同 Web Beats) */
@Composable
private fun TileBeats(beats: String?, avail: Double?) {
    val c = Aioa.colors
    val tone = when {
        avail == null -> c.textSecondary
        avail < 95 -> c.danger
        avail < 99 -> c.warning
        else -> c.success
    }
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("心跳 24h", c.textSecondary, 12, Modifier.weight(1f))
            Text(avail?.let { "%.1f%%".format(java.util.Locale.US, it) } ?: "-", tone, 12, weight = FontWeight.SemiBold)
        }
        Row(Modifier.fillMaxWidth().height(BEAT_H), horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            val cells = beats.orEmpty()
            if (cells.isEmpty()) Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(2.dp)).background(c.surfaceAlt))
            cells.forEach { ch ->
                val col = when (ch) {
                    'g' -> c.success
                    'y' -> c.warning
                    'r' -> c.danger
                    else -> c.surfaceAlt
                }
                Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(1.dp)).background(col))
            }
        }
    }
}
