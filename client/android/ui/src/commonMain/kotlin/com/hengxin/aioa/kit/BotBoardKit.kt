package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Dot
import com.hengxin.hxui.Panel
import com.hengxin.hxui.SectionTitle
import com.hengxin.hxui.Text

// Bot 看板 (#1115 P6, 入口 #1146) 的数据与画法, 放组件库好让 App 与桌面画廊 (同一份数据截图对照 Web) 共用:
// 一 Agent 一行, 状态点, 第 n/m 步 · 步骤名, 要看的处数, 今日累计, 北京时间 0 到 24 点时间条; 离线写快照时刻并置灰。
// 联网 (只读令牌, SSE 直连 hxoad, 退避, 缓存) 在 App 的 ui/overview/DirectSource.kt。

data class OvHost(val conn: String, val name: String, val base: String)
data class BotRow(
    val id: String, val label: String, val agent: String, val space: String, val state: String, val sessions: Int,
    val step: String, val stepTitle: String, val attention: Int, val running: Boolean, val last: Long,
    val todayMs: Long, val segs: List<Pair<Long, Long>>,
)
enum class DirectState { CONNECTING, LIVE, OFFLINE, NOKEY, NOHOST }
data class DirectStatus(val state: DirectState, val host: String = "", val at: Long = 0, val error: String = "", val rows: List<BotRow> = emptyList())

private const val DAY_MS = 86_400_000L
private const val BJ_OFFSET_MS = 8 * 3_600_000L
private const val DAY = 86_400_000f
private val BAR_H = 6.dp
private const val DIM = 0.6f
private val STATE_RANK = mapOf("working" to 0, "idle" to 1, "quiet" to 2)

/** SSE 文本切成事件, 返回没完的半截 (ping 注释不出事件)。 */
fun sseParse(buf: String, on: (String, String) -> Unit): String {
    var rest = buf
    while (true) {
        val i = rest.indexOf("\n\n")
        if (i < 0) return rest
        val block = rest.substring(0, i)
        rest = rest.substring(i + 2)
        var ev = "message"
        val data = mutableListOf<String>()
        block.split("\n").forEach { l ->
            if (l.startsWith("event: ")) ev = l.substring(7) else if (l.startsWith("data: ")) data += l.substring(6)
        }
        if (data.isNotEmpty()) on(ev, data.joinToString("\n"))
    }
}

/** 变了的行替换或加上, gone 的删掉。 */
fun applyDiff(rows: List<BotRow>, changed: List<BotRow>, gone: List<String>): List<BotRow> {
    val m = LinkedHashMap<String, BotRow>()
    rows.forEach { m[it.id] = it }
    gone.forEach { m.remove(it) }
    changed.forEach { m[it.id] = it }
    return m.values.toList()
}

fun routeOrder(hosts: List<OvHost>, last: String?): List<OvHost> {
    val i = hosts.indexOfFirst { it.conn == last }
    return if (i <= 0) hosts else listOf(hosts[i]) + hosts.filterIndexed { j, _ -> j != i }
}

fun sortRows(rows: List<BotRow>): List<BotRow> =
    rows.sortedWith(compareByDescending<BotRow> { it.attention > 0 }.thenBy { STATE_RANK[it.state] ?: 3 }.thenByDescending { it.last })

/** 北京时间当天 0 点。 */
fun bjDayStart(t: Long): Long = (t + BJ_OFFSET_MS).floorDiv(DAY_MS) * DAY_MS - BJ_OFFSET_MS

/** 今日累计: 命令在跑时最后一段延到现在 (本地走), 离线时 now 给快照时刻。 */
fun todayMs(r: BotRow, now: Long): Long {
    val lastEnd = r.segs.lastOrNull()?.second ?: 0L
    return r.todayMs + if (r.running && lastEnd > 0 && now > lastEnd) now - lastEnd else 0L
}

fun dur(ms: Long): String {
    val m = ms / 60_000
    return if (m < 60) "$m 分钟" else "${m / 60} 小时 ${m % 60} 分"
}

/** 北京时间的 时:分 (快照时刻用)。 */
fun bjHHmm(t: Long): String {
    val m = ((t - bjDayStart(t)) / 60_000).toInt()
    return "${(m / 60).toString().padStart(2, '0')}:${(m % 60).toString().padStart(2, '0')}"
}

/** 标题: 主人叫它 "Bot 看板" (#1146), 两端同名。 */
const val BOT_BOARD_TITLE = "Bot 看板"

/** 看板这一块的切点 (#1146, 同 Web POINT_BOT_BOARD): 总览与铃铛数据道都挂它, 插件与内部的皮按 id 包住或换掉。 */
const val POINT_BOT_BOARD = "ui.overview.bots"

/** 不在线时的一行说明; 没主机 / 没公钥也写出来, 不整块消失 (#1146: 消失等于找不到入口)。 */
fun botBoardNote(s: DirectStatus): String = when {
    s.state == DirectState.NOHOST && s.rows.isEmpty() -> "还没有能直连的主机 · 接上 hxoad 后这里列出每个 Bot"
    s.state == DirectState.NOKEY && s.rows.isEmpty() -> "hxoad 还没登记总览公钥, 暂时读不到"
    s.at > 0 -> "VPS 离线 · 显示 ${bjHHmm(s.at)} 的快照" + if (s.error.isNotEmpty()) " · ${s.error}" else ""
    s.state == DirectState.CONNECTING -> "正在连 VPS…"
    else -> "VPS 离线 · 还没有快照" + if (s.error.isNotEmpty()) " · ${s.error}" else ""
}

/** 面板本体: s 是数据源状态, now 在线时是每秒走的本地时钟, 离线时给快照时刻。 */
@Composable
fun BotBoardView(s: DirectStatus, now: Long, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val live = s.state == DirectState.LIVE
    val doing = s.rows.count { it.state == "working" }
    val day0 = bjDayStart(now)
    Column(modifier) {
        SectionTitle(BOT_BOARD_TITLE, s.rows.size)
        Panel(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(if (live) (if (doing > 0) "≥$doing 进行中" else "都歇着") else botBoardNote(s), c.textSecondary, 12)
                s.rows.forEach { r -> BotLine(r, now, day0, if (live) 1f else DIM) }
            }
        }
    }
}

@Composable
private fun BotLine(r: BotRow, now: Long, day0: Long, alpha: Float) {
    val c = Aioa.colors
    val dot = when (r.state) { "working" -> c.success; "idle" -> c.warning; else -> c.textSecondary }
    val stateText = when (r.state) { "working" -> "在干活"; "idle" -> "歇着"; else -> "安静" }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Dot(dot.copy(alpha = alpha))
            Spacer(Modifier.width(6.dp))
            Text(r.label + if (r.agent.isNotEmpty() && r.agent != "main") " · ${r.agent}" else "", c.text.copy(alpha = alpha), 13, Modifier.weight(1f), FontWeight.Medium)
            if (r.attention > 0) Text("${r.attention} 处要看  ", c.danger.copy(alpha = alpha), 11)
            Text("今日 ${dur(todayMs(r, now))}", c.textSecondary, 11)
        }
        val sub = (if (r.step.isNotEmpty()) "第 ${r.step} 步" + (if (r.stepTitle.isNotEmpty()) " · ${r.stepTitle}" else "") else stateText) +
            (if (r.space.isNotEmpty()) " · ${r.space}" else "") + (if (r.sessions > 1) " · ${r.sessions} 个会话" else "")
        Text(sub, c.textSecondary, 11, maxLines = 1)
        val track = c.surfaceAlt
        val on = c.success.copy(alpha = alpha)
        val mark = c.textSecondary
        Canvas(Modifier.fillMaxWidth().height(BAR_H)) {
            val w = size.width
            val x = { t: Long -> ((t - day0) / DAY).coerceIn(0f, 1f) * w }
            drawRoundRect(track, cornerRadius = CornerRadius(size.height / 2))
            r.segs.forEachIndexed { i, (a, b0) ->
                val b = if (i == r.segs.lastIndex && r.running) now else b0
                drawRoundRect(on, Offset(x(a), 0f), Size(maxOf(2f, x(b) - x(a)), size.height), CornerRadius(size.height / 2))
            }
            drawRect(mark, Offset(x(now), 0f), Size(1.5f, size.height))
        }
    }
}
