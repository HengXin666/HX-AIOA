package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.Capsule
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.hengxin.aioa.ui.settings.CfUsageCard
import com.hengxin.aioa.ui.term.AddHostDialog
import com.hengxin.aioa.ui.term.DeleteHostDialog
import com.hengxin.aioa.ui.term.setHostAuto
import com.hengxin.aioa.ui.term.updateHost
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import com.hengxin.aioa.ui.term.ShellPasswordDialog
import com.hengxin.aioa.ui.term.TermTab
import com.hengxin.aioa.ui.term.TerminalDialog
import com.hengxin.aioa.ui.term.execCommand
import com.hengxin.aioa.ui.docker.DockerPage
import androidx.activity.compose.BackHandler
import com.hengxin.aioa.Constants
import com.hengxin.aioa.kit.AdaptiveGrid
import com.hengxin.aioa.kit.Card
import com.hengxin.aioa.kit.CardHeader
import com.hengxin.aioa.kit.CardState
import com.hengxin.aioa.kit.LineChart
import com.hengxin.aioa.kit.Point
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.StatCard
import com.hengxin.aioa.kit.Text
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

const val SOURCE_PROBE = "探针"
const val KEY_CPU = "cpu"
private const val KEY_MEM = "mem"
private const val KEY_LOAD = "load"
private const val KEY_TEMP = "temp"
const val PERCENT = "%"
private const val CPU_ALERT = 90f
// 终端票据 60 秒有效, 留余量
private const val TICKET_REUSE_MS = 50_000L

private enum class MetricTile { CPU, MEM, LOAD, TEMP }

/** 服务器页 (资源页): CF 额度, 添加主机与在线探针 (GitHub 只在开发页, #152); 可见时 watch 两者用到的主体, 离开即取消, 服务端随之让探针停推。 */
@Composable
fun MetricsPage(chat: ChatModel) {
    val state = chat.metrics
    val spaces = chat.spaces
    val current = spaces.spaces.firstOrNull { it.id == spaces.currentId } ?: spaces.spaces.firstOrNull()
    WatchProbes(state, current?.metricSubjects().orEmpty())
    var adding by remember { mutableStateOf(false) }
    // 要密码的主机与拿到票据后做什么 (开终端标签, 或连 Docker 页)
    var askFor by remember { mutableStateOf<Pair<String, (String) -> Unit>?>(null) }
    // Docker 独立页 (#206): 资源页里用状态切整页
    var docker by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    // 终端标签 (#206): 同一主机 60 秒内再开不用重输密码
    var termTabs by remember { mutableStateOf(listOf<TermTab>()) }
    var termActive by remember { mutableStateOf("") }
    val tickets = remember { mutableMapOf<String, Pair<String, Long>>() }
    fun addTab(subject: String, ticket: String, init: String? = null, title: String = subject) {
        val tab = TermTab(java.util.UUID.randomUUID().toString(), subject, ticket, init, title)
        termTabs = termTabs + tab
        termActive = tab.sid
    }
    fun validTicket(subject: String): String? = tickets[subject]?.takeIf { System.currentTimeMillis() - it.second < TICKET_REUSE_MS }?.first
    fun withTicket(subject: String, then: (String) -> Unit) {
        validTicket(subject)?.let(then) ?: run { askFor = subject to then }
    }
    // init: Docker 页 "进入终端" 带来的 docker exec 命令, 标签接上后先发
    fun openTerm(subject: String, init: String? = null, title: String = subject) = withTicket(subject) { addTab(subject, it, init, title) }
    var dropping by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    dropping?.let { s -> DeleteHostDialog(s) { dropping = null } }
    if (adding) AddHostDialog { adding = false }
    askFor?.let { (s, then) ->
        ShellPasswordDialog(s, { askFor = null }) { ticket ->
            askFor = null
            tickets[s] = ticket to System.currentTimeMillis()
            then(ticket)
        }
    }
    if (termTabs.isNotEmpty()) {
        TerminalDialog(
            chat.terms, chat.metrics, termTabs, termActive,
            onSelect = { termActive = it },
            onAdd = { openTerm(it) },
            onCloseTab = { sid ->
                val i = termTabs.indexOfFirst { it.sid == sid }
                termTabs = termTabs.filter { it.sid != sid }
                if (termActive == sid) termActive = termTabs.getOrNull(i.coerceAtMost(termTabs.lastIndex))?.sid.orEmpty()
            },
            onClose = { termTabs = emptyList() },
        )
    }
    if (docker) {
        BackHandler { docker = false }
        DockerPage(chat.terms, state.hosts, ::validTicket, ::withTicket, onExec = { s, c -> openTerm(s, execCommand(c.name), "$s · ${c.name}") }, onClose = { docker = false })
        return
    }
    PageColumn(Tab.RESOURCES.label) {
        CfUsageCard()
        val carded = state.hosts.map { it.subject }.toSet()
        // 入口并成一组分组列表 (与设置页同一种行), 不再一张卡一行
        ListGroup {
            HomeRow("添加主机", "一行命令安装探针", lead = { Glyph("server") }, end = { Go() }, onClick = { adding = true })
            // Docker 独立页 (#206): 只列开了终端的在线主机, 门槛与终端相同
            if (state.hosts.any { it.shell && it.online }) HomeRow("Docker", "按 compose 项目看容器, 日志与配置文件", divider = true, lead = { Glyph("container") }, end = { Go() }, onClick = { docker = true })
        }
        // 主机一行一台, 点开才显示详细面板 (#138)
        var openHost by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf<String?>(null) }
        val clip = androidx.compose.ui.platform.LocalClipboardManager.current
        HostLines(state, openHost, menu = { h ->
            listOfNotNull(
                LongItem(if (openHost == h.subject) "收起详情" else "查看详情") { openHost = if (openHost == h.subject) null else h.subject },
                LongItem("复制主机名") { copyTo(context, clip, h.hostname ?: h.subject, "主机名") },
                h.ip?.let { ip -> LongItem("复制 IP") { copyTo(context, clip, ip, " IP") } },
                if (h.online && h.pv != null) LongItem("更新探针") { scope.launch { Capsule.show(updateHost(context, h.subject)) } } else null,
                if (h.pv != null) LongItem(if (h.auto) "关闭自动更新" else "开启自动更新") { scope.launch { Capsule.show(setHostAuto(context, h.subject, !h.auto)) } } else null,
                LongItem("删除主机", danger = true) { dropping = h.subject },
            )
        }) { s -> openHost = if (openHost == s) null else s }
        state.hosts.firstOrNull { it.subject == openHost }?.let { h ->
            HostPanel(
                state,
                h,
                onTerminal = { openTerm(h.subject) },
                onUpdate = { scope.launch { Capsule.show(updateHost(context, h.subject)) } },
                onDelete = { dropping = h.subject },
                onAuto = { on -> scope.launch { Capsule.show(setHostAuto(context, h.subject, on)) } },
            )
        }
        // 旧版探针不发主机卡片, 仍用原来的指标格子
        state.probes.filter { it !in carded }.forEach { Probe(state, it) }
    }
}

/** 行尾箭头: 点进去是一页。 */
@Composable
private fun Go() = Icon("chevron-right", Aioa.colors.textSecondary, 16.dp)

/** 页面可见期间声明在看全部在线探针, 以及当前工作台绑定的主体。 */
@Composable
fun WatchProbes(state: MetricsState, extra: Set<String> = emptySet()) {
    val subjects = (state.probes + extra).distinct()
    DisposableEffect(subjects) {
        state.watch(subjects)
        onDispose { state.watch(emptyList()) }
    }
}

@Composable
private fun Probe(state: MetricsState, subject: String) {
    val cpu = state.series(subject, KEY_CPU)
    val tiles = MetricTile.entries.filter { it != MetricTile.TEMP || state.series(subject, KEY_TEMP).isNotEmpty() }
    PageSection(subject)
    if (cpu.isEmpty()) {
        StatCard("cpu", "CPU", 0f, PERCENT, state = CardState.Loading, source = SOURCE_PROBE)
        return
    }
    AdaptiveGrid(tiles) { tile ->
        when (tile) {
            MetricTile.CPU -> Stat(state, subject, "cpu", "CPU", KEY_CPU, PERCENT)
            MetricTile.MEM -> Stat(state, subject, "memory-stick", "内存", KEY_MEM, PERCENT)
            MetricTile.LOAD -> Stat(state, subject, "gauge", "负载", KEY_LOAD, "")
            MetricTile.TEMP -> Stat(state, subject, "thermometer", "温度", KEY_TEMP, "°C")
        }
    }
    if (cpu.size > 1) {
        Card {
            CardHeader(Constants.ICON_ACTIVITY, "CPU 走势", SOURCE_PROBE)
            LineChart(cpu.map { (ts, v) -> Point(clock(ts), v) }, PERCENT, threshold = CPU_ALERT)
        }
    }
}

@Composable
private fun Stat(state: MetricsState, subject: String, icon: String, title: String, key: String, unit: String) {
    val series = state.series(subject, key).map { it.second }
    StatCard(icon, title, series.lastOrNull() ?: 0f, unit, trend = series, source = SOURCE_PROBE)
}

fun clock(ts: Long): String = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date(ts))
